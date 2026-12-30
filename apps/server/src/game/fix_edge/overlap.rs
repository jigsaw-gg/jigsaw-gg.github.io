//! Axis-aligned overlap between the locked edge and every other group.

use std::collections::HashSet;

use super::{group_centroid, group_members, piece_center, translate_members};
use crate::proto::game::v1::{BoardSnapshot, PieceState};

#[derive(Clone, Copy)]
struct Aabb {
    min_x: f32,
    min_y: f32,
    max_x: f32,
    max_y: f32,
}

/// How far a tab can reach past the cell. Matches the client piece pad, which
/// is the deepest cut plus a few pixels, so two outlines cannot touch.
fn tab_pad(cell_w: f32, cell_h: f32) -> f32 {
    0.42 * cell_w.max(cell_h)
}

fn piece_aabb(piece: &PieceState, cell_w: f32, cell_h: f32) -> Aabb {
    let (cx, cy) = piece_center(piece, cell_w, cell_h);
    let (w, h) = if piece.rotation % 2 == 1 {
        (cell_h, cell_w)
    } else {
        (cell_w, cell_h)
    };
    let pad = tab_pad(cell_w, cell_h);
    Aabb {
        min_x: cx - w / 2.0 - pad,
        min_y: cy - h / 2.0 - pad,
        max_x: cx + w / 2.0 + pad,
        max_y: cy + h / 2.0 + pad,
    }
}

fn overlaps(a: Aabb, b: Aabb) -> bool {
    a.min_x < b.max_x && a.max_x > b.min_x && a.min_y < b.max_y && a.max_y > b.min_y
}

fn groups_overlap(board: &BoardSnapshot, a: &[u32], b: &[u32], cell_w: f32, cell_h: f32) -> bool {
    for piece_a in &board.pieces {
        if !a.contains(&piece_a.piece_index) {
            continue;
        }
        let aa = piece_aabb(piece_a, cell_w, cell_h);
        for piece_b in &board.pieces {
            if !b.contains(&piece_b.piece_index) {
                continue;
            }
            if overlaps(aa, piece_aabb(piece_b, cell_w, cell_h)) {
                return true;
            }
        }
    }
    false
}

fn other_groups(board: &BoardSnapshot, fixed_group: u32, skip: &HashSet<u32>) -> Vec<u32> {
    let mut ids: Vec<u32> = board
        .pieces
        .iter()
        .filter(|piece| piece.group_id != fixed_group && !skip.contains(&piece.group_id))
        .map(|piece| piece.group_id)
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    ids.sort_unstable();
    ids
}

/// Push every other resting group off the locked edge until nothing overlaps.
pub fn separate_from_fixed(board: &mut BoardSnapshot, fixed_group: u32, cell_w: f32, cell_h: f32) {
    separate_from_fixed_except(board, fixed_group, cell_w, cell_h, &HashSet::new());
}

pub fn separate_from_fixed_except(
    board: &mut BoardSnapshot,
    fixed_group: u32,
    cell_w: f32,
    cell_h: f32,
    skip: &HashSet<u32>,
) {
    let fixed = group_members(board, fixed_group);
    if fixed.is_empty() {
        return;
    }
    let step = (cell_w.min(cell_h) * 0.2).max(1.0);
    for _ in 0..160 {
        let mut moved = false;
        let (fx, fy) = group_centroid(board, &fixed, cell_w, cell_h);
        for group_id in other_groups(board, fixed_group, skip) {
            let members = group_members(board, group_id);
            if members.is_empty() || !groups_overlap(board, &fixed, &members, cell_w, cell_h) {
                continue;
            }
            let (gx, gy) = group_centroid(board, &members, cell_w, cell_h);
            let mut dx = gx - fx;
            let mut dy = gy - fy;
            let dist = (dx * dx + dy * dy).sqrt();
            if dist < 1.0 {
                dx = 1.0;
                dy = 0.0;
            } else {
                dx /= dist;
                dy /= dist;
            }
            translate_members(board, &members, dx * step, dy * step);
            moved = true;
        }
        if !moved {
            break;
        }
    }
}

#[cfg(test)]
pub fn any_overlap_with_fixed(board: &BoardSnapshot, cell_w: f32, cell_h: f32) -> bool {
    if !board.edge_fixed {
        return false;
    }
    let fixed = group_members(board, board.edge_group_id);
    for group_id in other_groups(board, board.edge_group_id, &HashSet::new()) {
        let members = group_members(board, group_id);
        if groups_overlap(board, &fixed, &members, cell_w, cell_h) {
            return true;
        }
    }
    false
}
