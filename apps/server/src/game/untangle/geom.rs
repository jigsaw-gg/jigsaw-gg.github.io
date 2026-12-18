use crate::game::constants::MOTION_Q;
use crate::proto::game::v1::PieceState;

pub(super) const GAP_FRACTION: f32 = 0.18;

#[derive(Clone, Copy)]
pub(super) struct Aabb {
    pub min_x: f32,
    pub min_y: f32,
    pub max_x: f32,
    pub max_y: f32,
}

pub(super) fn dequant(q: i32) -> f32 {
    q as f32 / MOTION_Q as f32
}

pub(super) fn quant(px: f32) -> i32 {
    (px * MOTION_Q as f32).round() as i32
}

fn piece_center(piece: &PieceState, cell_w: f32, cell_h: f32) -> (f32, f32) {
    (
        dequant(piece.x_q) + cell_w / 2.0,
        dequant(piece.y_q) + cell_h / 2.0,
    )
}

pub(super) fn piece_aabb(piece: &PieceState, cell_w: f32, cell_h: f32) -> Aabb {
    let (cx, cy) = piece_center(piece, cell_w, cell_h);
    let (w, h) = if piece.rotation % 2 == 1 {
        (cell_h, cell_w)
    } else {
        (cell_w, cell_h)
    };
    Aabb {
        min_x: cx - w / 2.0,
        min_y: cy - h / 2.0,
        max_x: cx + w / 2.0,
        max_y: cy + h / 2.0,
    }
}

pub(super) fn inflate(aabb: Aabb, pad: f32) -> Aabb {
    Aabb {
        min_x: aabb.min_x - pad,
        min_y: aabb.min_y - pad,
        max_x: aabb.max_x + pad,
        max_y: aabb.max_y + pad,
    }
}

pub(super) fn overlaps(a: Aabb, b: Aabb) -> bool {
    a.min_x < b.max_x && a.max_x > b.min_x && a.min_y < b.max_y && a.max_y > b.min_y
}

pub(super) fn translate_group(pieces: &mut [PieceState], members: &[usize], dx: f32, dy: f32) {
    let dx_q = quant(dx);
    let dy_q = quant(dy);
    if dx_q == 0 && dy_q == 0 {
        return;
    }
    for &index in members {
        if let Some(piece) = pieces.get_mut(index) {
            piece.x_q = piece.x_q.wrapping_add(dx_q);
            piece.y_q = piece.y_q.wrapping_add(dy_q);
        }
    }
}

pub(super) fn group_centroid(
    pieces: &[PieceState],
    members: &[usize],
    cell_w: f32,
    cell_h: f32,
) -> (f32, f32) {
    let mut sx = 0.0;
    let mut sy = 0.0;
    for &index in members {
        if let Some(piece) = pieces.get(index) {
            let (cx, cy) = piece_center(piece, cell_w, cell_h);
            sx += cx;
            sy += cy;
        }
    }
    let n = members.len().max(1) as f32;
    (sx / n, sy / n)
}
