use tracing::Span;

use super::category::Category;
use super::spans::server_id;

/// Span for a merge request, with geometry fields filled in later.
pub fn merge_span() -> Span {
    tracing::info_span!(
        "merge",
        category = Category::PieceLogic.as_str(),
        server_id = %server_id(),
        jigsaw_session_id = tracing::field::Empty,
        jigsaw_player_id = tracing::field::Empty,
        jigsaw_session_elapsed_ms = tracing::field::Empty,
        game_id = tracing::field::Empty,
        player_id = tracing::field::Empty,
        accepted = tracing::field::Empty,
        reject_reason = tracing::field::Empty,
        moving_group_id = tracing::field::Empty,
        target_group_id = tracing::field::Empty,
        resulting_group_id = tracing::field::Empty,
        moving_members = tracing::field::Empty,
        target_members = tracing::field::Empty,
        anchor_index = tracing::field::Empty,
        client_anchor_x_q = tracing::field::Empty,
        client_anchor_y_q = tracing::field::Empty,
        server_anchor_x_q = tracing::field::Empty,
        server_anchor_y_q = tracing::field::Empty,
        shift_x_q = tracing::field::Empty,
        shift_y_q = tracing::field::Empty,
        gap_before_q = tracing::field::Empty,
        gap_after_q = tracing::field::Empty,
        snap_q = tracing::field::Empty,
        details_1 = "merge",
        details_2 = tracing::field::Empty,
        details_3 = tracing::field::Empty,
    )
}

/// Poses and membership recorded on a `merge` span.
pub struct MergeGeometry<'a> {
    pub accepted: bool,
    pub reject_reason: &'a str,
    pub moving_group_id: u32,
    pub target_group_id: u32,
    pub resulting_group_id: u32,
    pub moving_members: usize,
    pub target_members: usize,
    pub anchor_index: u32,
    pub client_anchor_x_q: i32,
    pub client_anchor_y_q: i32,
    pub server_anchor_x_q: i32,
    pub server_anchor_y_q: i32,
    pub shift_x_q: i32,
    pub shift_y_q: i32,
    pub gap_before_q: i32,
    pub gap_after_q: i32,
    pub snap_q: i32,
}

/// Merge accept/reject plus the poses that decide a residual hole.
pub fn record_merge_geometry(geom: MergeGeometry<'_>) {
    let span = Span::current();
    span.record("accepted", geom.accepted);
    span.record("reject_reason", geom.reject_reason);
    span.record("moving_group_id", geom.moving_group_id);
    span.record("target_group_id", geom.target_group_id);
    span.record("resulting_group_id", geom.resulting_group_id);
    span.record("moving_members", geom.moving_members as u64);
    span.record("target_members", geom.target_members as u64);
    span.record("anchor_index", geom.anchor_index);
    span.record("client_anchor_x_q", geom.client_anchor_x_q);
    span.record("client_anchor_y_q", geom.client_anchor_y_q);
    span.record("server_anchor_x_q", geom.server_anchor_x_q);
    span.record("server_anchor_y_q", geom.server_anchor_y_q);
    span.record("shift_x_q", geom.shift_x_q);
    span.record("shift_y_q", geom.shift_y_q);
    span.record("gap_before_q", geom.gap_before_q);
    span.record("gap_after_q", geom.gap_after_q);
    span.record("snap_q", geom.snap_q);
    span.record(
        "details_1",
        format!(
            "merge accepted={} gap_after_q={} snap_q={}",
            geom.accepted, geom.gap_after_q, geom.snap_q
        ),
    );
    span.record(
        "details_3",
        format!(
            "groups {}->{} result={} members={}+{} anchor={} shift=({},{}) gap_before_q={} reason={}",
            geom.moving_group_id,
            geom.target_group_id,
            geom.resulting_group_id,
            geom.moving_members,
            geom.target_members,
            geom.anchor_index,
            geom.shift_x_q,
            geom.shift_y_q,
            geom.gap_before_q,
            geom.reject_reason
        ),
    );
}
