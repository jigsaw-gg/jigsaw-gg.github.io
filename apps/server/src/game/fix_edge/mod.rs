//! Detect a fully assembled puzzle border, seat it at the table center by
//! center of mass, and keep other resting groups from overlapping it.

mod overlap;

use crate::game::constants::MOTION_Q;
use crate::game::grid::scatter_reserve;
use crate::game::rotation::rotate_members;
use crate::proto::game::v1::{BoardSnapshot, PieceState, PuzzleSetup};

#[cfg(test)]
pub use overlap::any_overlap_with_fixed;
pub use overlap::{separate_from_fixed, separate_from_fixed_except};

pub(super) fn dequant(q: i32) -> f32 {
    q as f32 / MOTION_Q as f32
}

fn quant(px: f32) -> i32 {
    (px * MOTION_Q as f32).round() as i32
}

pub(super) fn piece_center(piece: &PieceState, cell_w: f32, cell_h: f32) -> (f32, f32) {
    (
        dequant(piece.x_q) + cell_w / 2.0,
        dequant(piece.y_q) + cell_h / 2.0,
    )
}

pub fn is_border_piece(piece_index: u32, cols: u32, rows: u32) -> bool {
    if cols == 0 || rows == 0 {
        return false;
    }
    let col = piece_index % cols;
    let row = piece_index / cols;
    row == 0 || col == 0 || row + 1 == rows || col + 1 == cols
}

/// Group id shared by every border piece, or `None` when the frame is incomplete.
pub fn assembled_edge_group(board: &BoardSnapshot, cols: u32, rows: u32) -> Option<u32> {
    let mut group = None;
    let mut saw_border = false;
    for piece in &board.pieces {
        if !is_border_piece(piece.piece_index, cols, rows) {
            continue;
        }
        saw_border = true;
        match group {
            None => group = Some(piece.group_id),
            Some(id) if id != piece.group_id => return None,
            _ => {}
        }
    }
    if saw_border { group } else { None }
}

pub fn table_center(setup: &PuzzleSetup, cols: u32, rows: u32) -> (f32, f32) {
    let (min_x, min_y, max_x, max_y) = scatter_reserve(setup, cols, rows);
    ((min_x + max_x) / 2.0, (min_y + max_y) / 2.0)
}

pub(super) fn group_members(board: &BoardSnapshot, group_id: u32) -> Vec<u32> {
    board
        .pieces
        .iter()
        .filter(|piece| piece.group_id == group_id)
        .map(|piece| piece.piece_index)
        .collect()
}

pub(super) fn group_centroid(
    board: &BoardSnapshot,
    members: &[u32],
    cell_w: f32,
    cell_h: f32,
) -> (f32, f32) {
    let mut sx = 0.0;
    let mut sy = 0.0;
    let mut n = 0.0;
    for piece in &board.pieces {
        if members.contains(&piece.piece_index) {
            let (cx, cy) = piece_center(piece, cell_w, cell_h);
            sx += cx;
            sy += cy;
            n += 1.0;
        }
    }
    if n == 0.0 {
        (0.0, 0.0)
    } else {
        (sx / n, sy / n)
    }
}

pub(super) fn translate_members(board: &mut BoardSnapshot, members: &[u32], dx: f32, dy: f32) {
    let dx_q = quant(dx);
    let dy_q = quant(dy);
    if dx_q == 0 && dy_q == 0 {
        return;
    }
    for piece in &mut board.pieces {
        if members.contains(&piece.piece_index) {
            piece.x_q = piece.x_q.wrapping_add(dx_q);
            piece.y_q = piece.y_q.wrapping_add(dy_q);
            piece.rev = piece.rev.wrapping_add(1);
        }
    }
}

/// Rotate the assembled edge upright, put its center of mass on the table
/// center, lock it, and push every other group clear.
pub fn seat_assembled_edge(
    board: &mut BoardSnapshot,
    setup: &PuzzleSetup,
    cols: u32,
    rows: u32,
    cell_w: f32,
    cell_h: f32,
) -> Option<u32> {
    let group_id = assembled_edge_group(board, cols, rows)?;
    let members = group_members(board, group_id);
    if members.is_empty() {
        return None;
    }
    let rotation = board
        .pieces
        .iter()
        .find(|piece| piece.group_id == group_id)
        .map(|piece| piece.rotation % 4)
        .unwrap_or(0);
    if rotation != 0 {
        let turns = (4 - rotation) % 4;
        let pivot = members[0];
        rotate_members(&mut board.pieces, &members, pivot, turns);
    }
    let (cx, cy) = group_centroid(board, &members, cell_w, cell_h);
    let (ox, oy) = table_center(setup, cols, rows);
    translate_members(board, &members, ox - cx, oy - cy);
    board.edge_fixed = true;
    board.edge_group_id = group_id;
    separate_from_fixed(board, group_id, cell_w, cell_h);
    Some(group_id)
}

pub fn refresh_fixed_group(board: &mut BoardSnapshot, cols: u32, rows: u32) {
    if !board.edge_fixed {
        return;
    }
    if let Some(group_id) = assembled_edge_group(board, cols, rows) {
        board.edge_group_id = group_id;
    }
}

pub fn group_is_fixed(board: &BoardSnapshot, group_id: u32) -> bool {
    board.edge_fixed && board.edge_group_id == group_id
}

#[cfg(test)]
mod tests;
