use super::fanout::{broadcast_world, build_presence_frame, send_input_to};
use super::snap::{groups_are_adjacent, nearest_neighbor_gap};
use super::{Hold, RoomState};
use crate::game::constants::{MOTION_Q, SNAP_FRACTION};
use crate::game::sync_profile::SyncProfile;
use crate::otel;
use crate::proto::game::v1::{MergeGroups, MergeResult, server_envelope};

const MERGE_RETRY_REASON: &str = "retry in 100 ms";
const COMMITTED_MERGE_LIMIT: usize = 32;

/// One accepted join. Later requests that still name a group this commit
/// removed, or a piece that no longer sits in either requested group, lose.
#[derive(Clone)]
pub(super) struct CommittedMerge {
    player_id: String,
    client_merge_id: u64,
    moving_group_id: u32,
    target_group_id: u32,
    resulting_group_id: u32,
    members: Vec<u32>,
}

pub(super) fn handle_merge(st: &mut RoomState, player_id: &str, merge: MergeGroups) {
    let _guard = otel::piece_logic_span("merge").entered();
    otel::record_room_actor(&st.game_id, player_id);
    if let Some(prior) = replay_of(st, player_id, &merge) {
        reply_committed(st, player_id, &merge, &prior);
        return;
    }
    if conflicts_with_committed_merge(st, &merge) {
        reject(st, player_id, &merge, MERGE_RETRY_REASON);
        return;
    }
    let moving_hold = st.holdings.get(&merge.moving_group_id);
    if moving_hold.map(|h| h.player_id.as_str()) != Some(player_id) {
        let result = st.server_envelope(server_envelope::Body::MergeResult(MergeResult {
            client_merge_id: merge.client_merge_id,
            accepted: false,
            resulting_group_id: 0,
            member_piece_indices: vec![],
            board: None,
            reject_reason: "must hold moving group".into(),
        }));
        send_input_to(st, player_id, result);
        return;
    }

    if let Some(th) = st.holdings.get(&merge.target_group_id)
        && th.player_id != player_id
    {
        let result = st.server_envelope(server_envelope::Body::MergeResult(MergeResult {
            client_merge_id: merge.client_merge_id,
            accepted: false,
            resulting_group_id: 0,
            member_piece_indices: vec![],
            board: None,
            reject_reason: "target held by another player".into(),
        }));
        send_input_to(st, player_id, result);
        return;
    }

    let moving_members = if merge.moving_member_indices.is_empty() {
        st.group_members(merge.moving_group_id)
    } else {
        merge.moving_member_indices.clone()
    };
    let target_members = if merge.target_member_indices.is_empty() {
        st.group_members(merge.target_group_id)
    } else {
        merge.target_member_indices.clone()
    };

    if moving_members.is_empty() || target_members.is_empty() {
        let result = st.server_envelope(server_envelope::Body::MergeResult(MergeResult {
            client_merge_id: merge.client_merge_id,
            accepted: false,
            resulting_group_id: 0,
            member_piece_indices: vec![],
            board: None,
            reject_reason: "unknown groups".into(),
        }));
        send_input_to(st, player_id, result);
        return;
    }

    // The member lists come from the client, so the board's members count too.
    let mut rotations = moving_members
        .iter()
        .chain(&target_members)
        .copied()
        .chain(st.group_members(merge.moving_group_id))
        .chain(st.group_members(merge.target_group_id))
        .filter_map(|idx| st.piece(idx).map(|p| p.rotation));
    let rotation = rotations.next().unwrap_or(0);
    if rotations.any(|r| r != rotation) {
        let result = st.server_envelope(server_envelope::Body::MergeResult(MergeResult {
            client_merge_id: merge.client_merge_id,
            accepted: false,
            resulting_group_id: 0,
            member_piece_indices: vec![],
            board: None,
            reject_reason: "rotation mismatch".into(),
        }));
        send_input_to(st, player_id, result);
        return;
    }

    // The client sends the pose of the piece it drags, which is the hold's anchor.
    let anchor_index = st
        .holdings
        .get(&merge.moving_group_id)
        .map(|h| h.anchor_piece_index)
        .filter(|a| moving_members.contains(a))
        .unwrap_or(merge.moving_group_id);
    let shift = st.piece(anchor_index).map_or((0, 0), |anchor| {
        (
            merge.moving_anchor_x_q.wrapping_sub(anchor.x_q),
            merge.moving_anchor_y_q.wrapping_sub(anchor.y_q),
        )
    });

    let snap_px = (st.cell_w.min(st.cell_h) * SNAP_FRACTION).max(1.0);
    let snap_q = (snap_px * MOTION_Q as f32) as i32;
    let neighbors_ok = groups_are_adjacent(st.cols, &moving_members, &target_members)
        && nearest_neighbor_gap(st, &moving_members, shift, &target_members, rotation)
            <= snap_q * 4;

    if !neighbors_ok {
        let result = st.server_envelope(server_envelope::Body::MergeResult(MergeResult {
            client_merge_id: merge.client_merge_id,
            accepted: false,
            resulting_group_id: 0,
            member_piece_indices: vec![],
            board: None,
            reject_reason: "snap geometry rejected".into(),
        }));
        send_input_to(st, player_id, result);
        return;
    }

    for idx in &moving_members {
        if let Some(p) = st.piece_mut(*idx) {
            p.x_q = p.x_q.wrapping_add(shift.0);
            p.y_q = p.y_q.wrapping_add(shift.1);
        }
    }

    let resulting = merge.moving_group_id.min(merge.target_group_id);
    let mut all_members = moving_members.clone();
    all_members.extend(target_members.iter().copied());
    all_members.sort_unstable();
    all_members.dedup();

    let relay = st.sync_profile == SyncProfile::Relay;
    for idx in &all_members {
        if let Some(p) = st.piece_mut(*idx) {
            p.group_id = resulting;
            p.rev = p.rev.wrapping_add(1);
            p.connected_by_player_id = player_id.to_string();
            if relay {
                p.last_commit_player_id = player_id.to_string();
            }
        }
    }
    st.bump_board_rev();
    st.holdings.remove(&merge.moving_group_id);
    st.holdings.remove(&merge.target_group_id);
    // Keep hold on resulting group for the requester.
    st.holdings.insert(
        resulting,
        Hold {
            player_id: player_id.to_string(),
            anchor_piece_index: anchor_index,
            group_id: resulting,
            members: all_members.clone(),
        },
    );
    remember_commit(
        st,
        CommittedMerge {
            player_id: player_id.to_string(),
            client_merge_id: merge.client_merge_id,
            moving_group_id: merge.moving_group_id,
            target_group_id: merge.target_group_id,
            resulting_group_id: resulting,
            members: all_members.clone(),
        },
    );
    if let Some(player) = st.players.get_mut(player_id) {
        player.connections = player.connections.saturating_add(1);
    }
    let presence = build_presence_frame(st, Vec::new());
    broadcast_world(st, presence);

    let result = st.server_envelope(server_envelope::Body::MergeResult(MergeResult {
        client_merge_id: merge.client_merge_id,
        accepted: true,
        resulting_group_id: resulting,
        member_piece_indices: all_members,
        board: Some(st.board.clone()),
        reject_reason: String::new(),
    }));
    send_input_to(st, player_id, result);
}

fn reject(st: &mut RoomState, player_id: &str, merge: &MergeGroups, reason: &str) {
    let result = st.server_envelope(server_envelope::Body::MergeResult(MergeResult {
        client_merge_id: merge.client_merge_id,
        accepted: false,
        resulting_group_id: 0,
        member_piece_indices: vec![],
        board: None,
        reject_reason: reason.into(),
    }));
    send_input_to(st, player_id, result);
}

fn remember_commit(st: &mut RoomState, commit: CommittedMerge) {
    st.committed_merges.push_back(commit);
    while st.committed_merges.len() > COMMITTED_MERGE_LIMIT {
        st.committed_merges.pop_front();
    }
}

/// Same player, same id, same two groups: the join already committed.
fn replay_of(st: &RoomState, player_id: &str, merge: &MergeGroups) -> Option<CommittedMerge> {
    st.committed_merges
        .iter()
        .rev()
        .find(|prior| {
            prior.player_id == player_id
                && prior.client_merge_id == merge.client_merge_id
                && prior.moving_group_id == merge.moving_group_id
                && prior.target_group_id == merge.target_group_id
        })
        .cloned()
}

fn reply_committed(
    st: &mut RoomState,
    player_id: &str,
    merge: &MergeGroups,
    prior: &CommittedMerge,
) {
    let resulting = current_resulting_group(st, prior);
    let members = st.group_members(resulting);
    let result = st.server_envelope(server_envelope::Body::MergeResult(MergeResult {
        client_merge_id: merge.client_merge_id,
        accepted: true,
        resulting_group_id: resulting,
        member_piece_indices: members,
        board: Some(st.board.clone()),
        reject_reason: String::new(),
    }));
    send_input_to(st, player_id, result);
}

fn current_resulting_group(st: &RoomState, prior: &CommittedMerge) -> u32 {
    if !st.group_members(prior.resulting_group_id).is_empty() {
        return prior.resulting_group_id;
    }
    prior
        .members
        .iter()
        .find_map(|idx| st.piece(*idx).map(|piece| piece.group_id))
        .unwrap_or(prior.resulting_group_id)
}

/// True when an earlier commit already moved a group or piece this request names.
fn conflicts_with_committed_merge(st: &RoomState, merge: &MergeGroups) -> bool {
    let pieces = requested_pieces(st, merge);
    st.committed_merges.iter().any(|prior| {
        let consumed = [merge.moving_group_id, merge.target_group_id]
            .into_iter()
            .any(|id| {
                (id == prior.moving_group_id || id == prior.target_group_id)
                    && id != prior.resulting_group_id
                    && st.group_members(id).is_empty()
            });
        if consumed {
            return true;
        }
        let overlaps = pieces.iter().any(|idx| prior.members.contains(idx));
        overlaps
            && pieces.iter().any(|idx| {
                st.piece(*idx).is_none_or(|piece| {
                    piece.group_id != merge.moving_group_id
                        && piece.group_id != merge.target_group_id
                })
            })
    })
}

fn requested_pieces(st: &RoomState, merge: &MergeGroups) -> Vec<u32> {
    let mut pieces = Vec::new();
    if merge.moving_member_indices.is_empty() {
        pieces.extend(st.group_members(merge.moving_group_id));
    } else {
        pieces.extend(merge.moving_member_indices.iter().copied());
    }
    if merge.target_member_indices.is_empty() {
        pieces.extend(st.group_members(merge.target_group_id));
    } else {
        pieces.extend(merge.target_member_indices.iter().copied());
    }
    pieces.sort_unstable();
    pieces.dedup();
    pieces
}
