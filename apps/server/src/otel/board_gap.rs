use tracing::Span;

use super::category::Category;
use super::spans::server_id;

/// Worst joined-neighbor gap on the authoritative board.
pub fn board_gap_span() -> Span {
    tracing::info_span!(
        "board_gap",
        category = Category::PieceLogic.as_str(),
        server_id = %server_id(),
        jigsaw_session_id = tracing::field::Empty,
        jigsaw_player_id = tracing::field::Empty,
        jigsaw_session_elapsed_ms = tracing::field::Empty,
        game_id = tracing::field::Empty,
        player_id = tracing::field::Empty,
        source = tracing::field::Empty,
        board_rev = tracing::field::Empty,
        max_gap_q = tracing::field::Empty,
        max_gap_px = tracing::field::Empty,
        snap_q = tracing::field::Empty,
        snap_px = tracing::field::Empty,
        hole = tracing::field::Empty,
        piece_index = tracing::field::Empty,
        neighbor_index = tracing::field::Empty,
        group_id = tracing::field::Empty,
        col = tracing::field::Empty,
        row = tracing::field::Empty,
        neighbor_col = tracing::field::Empty,
        neighbor_row = tracing::field::Empty,
        rotation = tracing::field::Empty,
        piece_x_q = tracing::field::Empty,
        piece_y_q = tracing::field::Empty,
        neighbor_x_q = tracing::field::Empty,
        neighbor_y_q = tracing::field::Empty,
        connected_by_player_id = tracing::field::Empty,
        grouped_pieces = tracing::field::Empty,
        details_1 = "board_gap",
        details_2 = tracing::field::Empty,
        details_3 = tracing::field::Empty,
    )
}

/// Geometry recorded on a `board_gap` span.
pub struct BoardGap<'a> {
    pub source: &'a str,
    pub board_rev: u64,
    pub max_gap_q: i32,
    pub max_gap_px: f32,
    pub snap_q: i32,
    pub snap_px: f32,
    pub hole: bool,
    pub piece_index: u32,
    pub neighbor_index: u32,
    pub group_id: u32,
    pub col: u32,
    pub row: u32,
    pub neighbor_col: u32,
    pub neighbor_row: u32,
    pub rotation: u32,
    pub piece_x_q: i32,
    pub piece_y_q: i32,
    pub neighbor_x_q: i32,
    pub neighbor_y_q: i32,
    pub connected_by_player_id: &'a str,
    pub grouped_pieces: usize,
}

/// Fill the current `board_gap` span. Independent of client telemetry opt-in.
pub fn record_board_gap(gap: BoardGap<'_>) {
    let span = Span::current();
    span.record("source", gap.source);
    span.record("board_rev", gap.board_rev);
    span.record("max_gap_q", gap.max_gap_q);
    span.record("max_gap_px", gap.max_gap_px);
    span.record("snap_q", gap.snap_q);
    span.record("snap_px", gap.snap_px);
    span.record("hole", gap.hole);
    span.record("piece_index", gap.piece_index);
    span.record("neighbor_index", gap.neighbor_index);
    span.record("group_id", gap.group_id);
    span.record("col", gap.col);
    span.record("row", gap.row);
    span.record("neighbor_col", gap.neighbor_col);
    span.record("neighbor_row", gap.neighbor_row);
    span.record("rotation", gap.rotation);
    span.record("piece_x_q", gap.piece_x_q);
    span.record("piece_y_q", gap.piece_y_q);
    span.record("neighbor_x_q", gap.neighbor_x_q);
    span.record("neighbor_y_q", gap.neighbor_y_q);
    span.record("connected_by_player_id", gap.connected_by_player_id);
    span.record("grouped_pieces", gap.grouped_pieces as u64);
    span.record(
        "details_1",
        format!(
            "board_gap source={} hole={} gap_px={:.1} snap_px={:.1}",
            gap.source, gap.hole, gap.max_gap_px, gap.snap_px
        ),
    );
    span.record(
        "details_3",
        format!(
            "rev={} pieces {}-{} group={} cell {},{}-{},{} pose ({},{})-({},{}) rot={} by={}",
            gap.board_rev,
            gap.piece_index,
            gap.neighbor_index,
            gap.group_id,
            gap.col,
            gap.row,
            gap.neighbor_col,
            gap.neighbor_row,
            gap.piece_x_q,
            gap.piece_y_q,
            gap.neighbor_x_q,
            gap.neighbor_y_q,
            gap.rotation,
            gap.connected_by_player_id
        ),
    );
}
