use tracing::Span;

use super::category::Category;
use super::spans::server_id;

/// Span for a release, with the pose-vs-rotation check filled in later.
pub fn release_span() -> Span {
    tracing::info_span!(
        "release",
        category = Category::PieceLogic.as_str(),
        server_id = %server_id(),
        jigsaw_session_id = tracing::field::Empty,
        jigsaw_player_id = tracing::field::Empty,
        jigsaw_session_elapsed_ms = tracing::field::Empty,
        game_id = tracing::field::Empty,
        player_id = tracing::field::Empty,
        poses_kept = tracing::field::Empty,
        pose_count = tracing::field::Empty,
        gap_before_q = tracing::field::Empty,
        gap_after_q = tracing::field::Empty,
        snap_q = tracing::field::Empty,
        rotation = tracing::field::Empty,
        details_1 = "release",
        details_2 = tracing::field::Empty,
        details_3 = tracing::field::Empty,
    )
}

/// Whether a release kept the client's resting poses.
pub struct ReleasePoses {
    pub poses_kept: bool,
    pub pose_count: usize,
    pub gap_before_q: i32,
    pub gap_after_q: i32,
    pub snap_q: i32,
    pub rotation: u32,
}

/// Fill the current `release` span with the gap check.
pub fn record_release_poses(poses: ReleasePoses) {
    let span = Span::current();
    span.record("poses_kept", poses.poses_kept);
    span.record("pose_count", poses.pose_count as u64);
    span.record("gap_before_q", poses.gap_before_q);
    span.record("gap_after_q", poses.gap_after_q);
    span.record("snap_q", poses.snap_q);
    span.record("rotation", poses.rotation);
    span.record(
        "details_1",
        format!("release poses_kept={}", poses.poses_kept),
    );
    span.record(
        "details_3",
        format!(
            "poses={} gap_before_q={} gap_after_q={} snap_q={} rot={}",
            poses.pose_count, poses.gap_before_q, poses.gap_after_q, poses.snap_q, poses.rotation
        ),
    );
}
