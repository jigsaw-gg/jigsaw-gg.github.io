use std::collections::HashSet;

use super::fanout::send_input_to;
use super::tick::maybe_push_pose_tick;
use super::{Hold, RoomState, now_ms};
use crate::game::motion::Trajectory;
use crate::game::rotation::rotate_members;
use crate::game::sync_profile::SyncProfile;
use crate::otel;
use crate::proto::game::v1::{ClaimResult, server_envelope};

pub(super) fn handle_claim(
    st: &mut RoomState,
    player_id: &str,
    claim: crate::proto::game::v1::ClaimControl,
) {
    let _guard = otel::piece_logic_span("claim").entered();
    otel::record_room_actor(&st.game_id, player_id);
    if st.won || super::untangle_anim::animating(st) {
        let result = st.server_envelope(server_envelope::Body::ClaimResult(ClaimResult {
            client_claim_id: claim.client_claim_id,
            accepted: false,
            granted_piece_indices: Vec::new(),
            denied_piece_indices: claim.piece_indices.clone(),
            holder_player_id: String::new(),
        }));
        send_input_to(st, player_id, result);
        return;
    }
    let mut granted = Vec::new();
    let mut denied = Vec::new();
    let mut holder = String::new();

    // Expand to unique group memberships for requested pieces.
    let mut groups: HashSet<u32> = HashSet::new();
    for idx in &claim.piece_indices {
        if let Some(p) = st.piece(*idx) {
            groups.insert(p.group_id);
        } else {
            denied.push(*idx);
        }
    }

    for group_id in groups {
        let members = st.group_members(group_id);
        let contested = members.iter().find_map(|m| {
            let h = st.holder_of_piece(*m)?;
            if h != player_id {
                Some(h.to_string())
            } else {
                None
            }
        });
        if let Some(other) = contested {
            denied.extend(members);
            if holder.is_empty() {
                holder = other;
            }
        } else {
            granted.extend(members.iter().copied());
            let anchor = if members.contains(&claim.anchor_piece_index) {
                claim.anchor_piece_index
            } else {
                *members.first().unwrap_or(&group_id)
            };
            let held_since_ms = st
                .holdings
                .get(&group_id)
                .filter(|hold| hold.player_id == player_id)
                .map(|hold| hold.held_since_ms)
                .unwrap_or_else(now_ms);
            st.holdings.insert(
                group_id,
                Hold {
                    player_id: player_id.to_string(),
                    anchor_piece_index: anchor,
                    group_id,
                    members: members.clone(),
                    held_since_ms,
                },
            );
        }
    }

    let accepted = !granted.is_empty();
    if accepted {
        st.note_human_piece_move(player_id);
    }
    let result = st.server_envelope(server_envelope::Body::ClaimResult(ClaimResult {
        client_claim_id: claim.client_claim_id,
        accepted,
        granted_piece_indices: granted,
        denied_piece_indices: denied,
        holder_player_id: holder,
    }));
    send_input_to(st, player_id, result);
}

pub(super) fn handle_release(
    st: &mut RoomState,
    player_id: &str,
    release: crate::proto::game::v1::ReleaseControl,
) {
    let _guard = otel::piece_logic_span("release").entered();
    otel::record_room_actor(&st.game_id, player_id);
    let relay = st.sync_profile == SyncProfile::Relay;
    let targets: HashSet<u32> = if release.piece_indices.is_empty() {
        st.holdings
            .iter()
            .filter(|(_, h)| h.player_id == player_id)
            .map(|(g, _)| *g)
            .collect()
    } else {
        release
            .piece_indices
            .iter()
            .filter_map(|idx| st.piece(*idx).map(|p| p.group_id))
            .collect()
    };
    // Release commits x/y and ignores rotation. A client that missed a turn
    // can send the layout from an older quarter-turn. Keep the board poses
    // when that layout opens a hole the group did not already have.
    let gap_before_q = super::board_gap::worst_gap_q_for_groups(st, &targets, &st.board.pieces);
    let mut proposed = st.board.pieces.clone();
    let mut pose_count = 0usize;
    for pose in &release.final_poses {
        if st.holder_of_piece(pose.piece_index) != Some(player_id) {
            continue;
        }
        if let Some(piece) = proposed
            .iter_mut()
            .find(|piece| piece.piece_index == pose.piece_index)
        {
            piece.x_q = pose.x_q;
            piece.y_q = pose.y_q;
            pose_count += 1;
        }
    }
    let gap_after_q = super::board_gap::worst_gap_q_for_groups(st, &targets, &proposed);
    let snap_q = super::board_gap::snap_gap_q(st);
    let poses_kept = !(gap_after_q > snap_q && gap_after_q > gap_before_q);
    let rotation = targets
        .iter()
        .find_map(|group_id| {
            st.board
                .pieces
                .iter()
                .find(|piece| piece.group_id == *group_id)
                .map(|piece| piece.rotation)
        })
        .unwrap_or(0);
    otel::record_release_poses(otel::ReleasePoses {
        poses_kept,
        pose_count,
        gap_before_q,
        gap_after_q,
        snap_q,
        rotation,
    });
    for pose in &release.final_poses {
        if st.holder_of_piece(pose.piece_index) != Some(player_id) {
            continue;
        }
        if let Some(piece) = st.piece_mut(pose.piece_index) {
            if poses_kept {
                piece.x_q = pose.x_q;
                piece.y_q = pose.y_q;
            }
            // Bump even when the poses are dropped, so the releasing client
            // accepts the next tick and returns to the board poses.
            piece.rev = piece.rev.wrapping_add(1);
            if relay {
                piece.last_commit_player_id = player_id.to_string();
            }
        }
    }
    st.bump_board_rev();

    for g in targets {
        if let Some(h) = st.holdings.get(&g)
            && h.player_id == player_id
        {
            st.holdings.remove(&g);
        }
    }

    if let Some(p) = st.players.get_mut(player_id) {
        p.held = Trajectory::default();
        p.relay_held = None;
    }
    super::board_gap::note_board_gap(st, "release", Some(player_id));
    super::release_hold_vote::tick_vote(st);
}

pub(super) fn handle_move_held(
    st: &mut RoomState,
    player_id: &str,
    mv: crate::proto::game::v1::MoveHeld,
) {
    let _guard = otel::piece_logic_span("move_held").entered();
    otel::record_room_actor(&st.game_id, player_id);
    if st.won {
        otel::record_move_held_accepted(false);
        return;
    }
    let holds_ok = st.holdings.values().any(|h| {
        h.player_id == player_id
            && (h.group_id == mv.group_id || h.anchor_piece_index == mv.anchor_piece_index)
    });
    if !holds_ok {
        otel::record_move_held_accepted(false);
        return;
    }
    otel::record_move_held_accepted(true);
    if let Some(sample) = mv.motion {
        let now = now_ms() as f64;
        if let Some(p) = st.players.get_mut(player_id) {
            if st.sync_profile == SyncProfile::Relay {
                p.relay_held = Some(sample);
            } else {
                p.held.push_sample(&sample, now);
            }
        }
        // Refresh member list / anchor if provided.
        if let Some(h) = st.holdings.get_mut(&mv.group_id)
            && h.player_id == player_id
        {
            h.anchor_piece_index = mv.anchor_piece_index;
            if !mv.member_piece_indices.is_empty() {
                h.members = mv.member_piece_indices;
            }
        }
        maybe_push_pose_tick(st);
    }
}

pub(super) fn handle_rotate(
    st: &mut RoomState,
    player_id: &str,
    rotate: crate::proto::game::v1::RotateHeld,
) {
    let _guard = otel::piece_logic_span("rotate").entered();
    otel::record_room_actor(&st.game_id, player_id);
    let turns = rotate.quarter_turns % 4;
    if st.won || !st.setup.rotation_enabled || turns == 0 {
        return;
    }
    if super::untangle_anim::animating(st) {
        return;
    }
    let held_group = |group_id: u32| {
        st.holdings
            .get(&group_id)
            .filter(|h| h.player_id == player_id)
            .map(|h| h.anchor_piece_index)
    };
    let target = match st.piece(rotate.anchor_piece_index).map(|p| p.group_id) {
        Some(group_id) if held_group(group_id).is_some() => {
            Some((group_id, rotate.anchor_piece_index))
        }
        _ => held_group(rotate.group_id).map(|anchor| (rotate.group_id, anchor)),
    };
    let Some((group_id, pivot)) = target else {
        return;
    };
    let members = st.group_members(group_id);
    if !members.contains(&pivot) || !rotate_members(&mut st.board.pieces, &members, pivot, turns) {
        return;
    }
    st.bump_board_rev();
    if let Some(h) = st.holdings.get_mut(&group_id) {
        h.anchor_piece_index = pivot;
    }
    super::board_gap::note_board_gap(st, "rotate", Some(player_id));
    super::win::maybe_pronounce_win(st);
}
