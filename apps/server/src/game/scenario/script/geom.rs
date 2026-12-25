//! Piece-box geometry for the visual-scenario pointers.

use crate::game::constants::MOTION_Q;
use crate::proto::game::v1::PieceState;

#[derive(Debug, Clone, Copy)]
pub(crate) struct BoardGeom {
    pub left_top: (f32, f32),
    pub right_top: (f32, f32),
    pub left_bottom: (f32, f32),
    pub right_bottom: (f32, f32),
    pub left_middle: (f32, f32),
    pub center: (f32, f32),
    /// Piece index whose center is `left_top`.
    pub left_top_index: u32,
    /// Right end of the sine, in the same space as piece centers.
    pub travel_x: f32,
    /// Peak deviation of the sine: half the vertical piece box.
    pub amplitude: f32,
}

impl BoardGeom {
    fn degenerate() -> Self {
        Self {
            left_top: (0.0, 0.0),
            right_top: (64.0, 0.0),
            left_bottom: (0.0, 64.0),
            right_bottom: (64.0, 64.0),
            left_middle: (0.0, 32.0),
            center: (32.0, 32.0),
            left_top_index: 0,
            travel_x: 64.0,
            amplitude: 32.0,
        }
    }
}

/// Piece-center targets from the resting board. Pointers sit on the piece
/// center nearest each corner (or the left edge at mid height).
pub(crate) fn board_geom(pieces: &[PieceState], cell_w: f32, cell_h: f32) -> BoardGeom {
    if pieces.is_empty() || cell_w <= 0.0 || cell_h <= 0.0 {
        return BoardGeom::degenerate();
    }
    let mut min_x = f32::MAX;
    let mut min_y = f32::MAX;
    let mut max_x = f32::MIN;
    let mut max_y = f32::MIN;
    let mut centers: Vec<(u32, f32, f32)> = Vec::with_capacity(pieces.len());
    for piece in pieces {
        let x = piece.x_q as f32 / MOTION_Q as f32;
        let y = piece.y_q as f32 / MOTION_Q as f32;
        min_x = min_x.min(x);
        min_y = min_y.min(y);
        max_x = max_x.max(x + cell_w);
        max_y = max_y.max(y + cell_h);
        centers.push((piece.piece_index, x + cell_w * 0.5, y + cell_h * 0.5));
    }
    let left_piece = nearest_piece(&centers, min_x, min_y);
    let left_top = (left_piece.1, left_piece.2);
    let right_top = nearest(&centers, max_x, min_y);
    let left_bottom = nearest(&centers, min_x, max_y);
    let right_bottom = nearest(&centers, max_x, max_y);
    let mid_y = (min_y + max_y) * 0.5;
    let left_middle = nearest(&centers, min_x, mid_y);
    let right_x = centers.iter().map(|p| p.1).fold(f32::MIN, f32::max);
    let span_x = (max_x - min_x).max(cell_w).max(64.0);
    let travel_x = if right_x > left_middle.0 + 1.0 {
        right_x
    } else {
        left_middle.0 + span_x
    };
    BoardGeom {
        left_top,
        right_top,
        left_bottom,
        right_bottom,
        left_middle,
        center: ((min_x + max_x) * 0.5, mid_y),
        left_top_index: left_piece.0,
        travel_x,
        amplitude: (max_y - min_y) * 0.5,
    }
}

fn nearest(points: &[(u32, f32, f32)], tx: f32, ty: f32) -> (f32, f32) {
    let piece = nearest_piece(points, tx, ty);
    (piece.1, piece.2)
}

fn nearest_piece(points: &[(u32, f32, f32)], tx: f32, ty: f32) -> (u32, f32, f32) {
    let best = points.iter().copied().min_by(|a, b| {
        let da = (a.1 - tx).hypot(a.2 - ty);
        let db = (b.1 - tx).hypot(b.2 - ty);
        da.total_cmp(&db).then(a.0.cmp(&b.0))
    });
    best.unwrap_or((0, tx, ty))
}
