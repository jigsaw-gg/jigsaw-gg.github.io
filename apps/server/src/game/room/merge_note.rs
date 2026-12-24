use super::RoomState;
use super::fanout::send_input_to;
use crate::otel;
use crate::proto::game::v1::{MergeGroups, MergeResult, server_envelope};

#[allow(clippy::too_many_arguments)]
pub(super) fn note_merge(
    merge: &MergeGroups,
    accepted: bool,
    reject_reason: &str,
    moving_members: &[u32],
    target_members: &[u32],
    anchor_index: u32,
    server_anchor_x_q: i32,
    server_anchor_y_q: i32,
    shift: (i32, i32),
    gap_before_q: i32,
    gap_after_q: i32,
    snap_q: i32,
) {
    otel::record_merge_geometry(otel::MergeGeometry {
        accepted,
        reject_reason,
        moving_group_id: merge.moving_group_id,
        target_group_id: merge.target_group_id,
        resulting_group_id: if accepted {
            merge.moving_group_id.min(merge.target_group_id)
        } else {
            0
        },
        moving_members: moving_members.len(),
        target_members: target_members.len(),
        anchor_index,
        client_anchor_x_q: merge.moving_anchor_x_q,
        client_anchor_y_q: merge.moving_anchor_y_q,
        server_anchor_x_q,
        server_anchor_y_q,
        shift_x_q: shift.0,
        shift_y_q: shift.1,
        gap_before_q,
        gap_after_q,
        snap_q,
    });
}

pub(super) fn reject_merge(st: &mut RoomState, player_id: &str, merge: &MergeGroups, reason: &str) {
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
