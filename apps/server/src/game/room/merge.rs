use super::RoomState;
use super::merge_apply::apply_accepted_merge;
use super::merge_commit::{conflicts_with_committed_merge, replay_of, reply_committed};
use super::merge_note::{note_merge, reject_merge};
use super::snap::{groups_are_adjacent, nearest_neighbor_gap};
use crate::game::constants::{MOTION_Q, SNAP_FRACTION};
use crate::otel;
use crate::proto::game::v1::MergeGroups;

const MERGE_RETRY_REASON: &str = "retry in 100 ms";

pub(super) fn handle_merge(st: &mut RoomState, player_id: &str, merge: MergeGroups) {
    let _guard = otel::piece_logic_span("merge").entered();
    otel::record_room_actor(&st.game_id, player_id);
    if st.won {
        deny(st, player_id, &merge, "won", &[], &[]);
        return;
    }
    if super::untangle_anim::animating(st) {
        deny(st, player_id, &merge, "untangle in progress", &[], &[]);
        return;
    }
    if let Some(prior) = replay_of(st, player_id, &merge) {
        note_merge(&merge, true, "replay", &[], &[], 0, 0, 0, (0, 0), 0, 0, 0);
        reply_committed(st, player_id, &merge, &prior);
        return;
    }
    if conflicts_with_committed_merge(st, &merge) {
        deny(st, player_id, &merge, MERGE_RETRY_REASON, &[], &[]);
        return;
    }
    let moving_hold = st.holdings.get(&merge.moving_group_id);
    if moving_hold.map(|h| h.player_id.as_str()) != Some(player_id) {
        deny(st, player_id, &merge, "must hold moving group", &[], &[]);
        return;
    }

    if let Some(th) = st.holdings.get(&merge.target_group_id)
        && th.player_id != player_id
    {
        deny(
            st,
            player_id,
            &merge,
            "target held by another player",
            &[],
            &[],
        );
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
        deny(
            st,
            player_id,
            &merge,
            "unknown groups",
            &moving_members,
            &target_members,
        );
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
        deny(
            st,
            player_id,
            &merge,
            "rotation mismatch",
            &moving_members,
            &target_members,
        );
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
    let gap_before = nearest_neighbor_gap(st, &moving_members, (0, 0), &target_members, rotation);
    let gap_shifted = nearest_neighbor_gap(st, &moving_members, shift, &target_members, rotation);
    let neighbors_ok =
        groups_are_adjacent(st.cols, &moving_members, &target_members) && gap_shifted <= snap_q * 4;

    let (server_anchor_x_q, server_anchor_y_q) = st
        .piece(anchor_index)
        .map(|p| (p.x_q, p.y_q))
        .unwrap_or((0, 0));

    if !neighbors_ok {
        note_merge(
            &merge,
            false,
            "snap geometry rejected",
            &moving_members,
            &target_members,
            anchor_index,
            server_anchor_x_q,
            server_anchor_y_q,
            shift,
            gap_before,
            gap_shifted,
            snap_q,
        );
        reject_merge(st, player_id, &merge, "snap geometry rejected");
        return;
    }

    apply_accepted_merge(
        st,
        player_id,
        &merge,
        &moving_members,
        &target_members,
        anchor_index,
        shift,
    );
    super::board_gap::note_board_gap(st, "merge", Some(player_id));
    super::win::maybe_pronounce_win(st);
    let gap_after = nearest_neighbor_gap(st, &moving_members, (0, 0), &target_members, rotation);
    note_merge(
        &merge,
        true,
        "",
        &moving_members,
        &target_members,
        anchor_index,
        server_anchor_x_q,
        server_anchor_y_q,
        shift,
        gap_before,
        gap_after,
        snap_q,
    );
}

fn deny(
    st: &mut RoomState,
    player_id: &str,
    merge: &MergeGroups,
    reason: &str,
    moving_members: &[u32],
    target_members: &[u32],
) {
    note_merge(
        merge,
        false,
        reason,
        moving_members,
        target_members,
        0,
        0,
        0,
        (0, 0),
        0,
        0,
        0,
    );
    reject_merge(st, player_id, merge, reason);
}
