use super::fanout::{broadcast_world, build_presence_frame, send_input_to};
use super::merge_commit::{CommittedMerge, remember_commit};
use super::{Hold, RoomState, now_ms};
use crate::game::sync_profile::SyncProfile;
use crate::proto::game::v1::{MergeGroups, MergeResult, server_envelope};

pub(super) fn apply_accepted_merge(
    st: &mut RoomState,
    player_id: &str,
    merge: &MergeGroups,
    moving_members: &[u32],
    target_members: &[u32],
    anchor_index: u32,
    shift: (i32, i32),
) {
    for idx in moving_members {
        if let Some(p) = st.piece_mut(*idx) {
            p.x_q = p.x_q.wrapping_add(shift.0);
            p.y_q = p.y_q.wrapping_add(shift.1);
        }
    }

    let resulting = merge.moving_group_id.min(merge.target_group_id);
    let mut all_members = moving_members.to_vec();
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
    let held_since_ms = [merge.moving_group_id, merge.target_group_id]
        .into_iter()
        .filter_map(|group_id| st.holdings.get(&group_id))
        .filter(|hold| hold.player_id == player_id)
        .map(|hold| hold.held_since_ms)
        .min()
        .unwrap_or_else(now_ms);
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
            held_since_ms,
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
    let joined_fixed = st.board.edge_fixed
        && (merge.moving_group_id == st.board.edge_group_id
            || merge.target_group_id == st.board.edge_group_id);
    if joined_fixed {
        st.board.edge_group_id = resulting;
        if let Some(hold) = st.holdings.get(&resulting) {
            let holder = hold.player_id.clone();
            super::tick::force_release_player(st, &holder, "fix-edge");
        }
    }
    super::fix_edge_tally::after_board_change(st);
    super::fix_edge_vote::maybe_autostart(st, player_id);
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
