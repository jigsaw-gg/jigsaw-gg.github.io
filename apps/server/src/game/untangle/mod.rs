//! Spread connected groups apart along rays from the table center, then pack
//! them back with the opening scatter slot gap. The start-of-game center
//! reserve stays empty, with that same gap, except for large groups and long
//! connected image edges.

pub mod anim;
mod compact;
mod expand;
mod geom;
mod groups;

use std::collections::HashSet;

use crate::game::grid::scatter_reserve;
use crate::proto::game::v1::{BoardSnapshot, PuzzleSetup};
use compact::{compact_along_rays, push_clear_of_reserve};
use expand::{expand_until_clear, ray_dir};
use geom::{Aabb, Gap, translate_group};
use groups::{collect_groups, refresh_centroids};

/// Rearrange resting groups: expand along rays from the table center until
/// nothing overlaps, push loose groups out of the start reserve, then compact
/// back along those rays.
pub fn untangle_board(
    board: &mut BoardSnapshot,
    setup: &PuzzleSetup,
    cols: u32,
    rows: u32,
    cell_w: f32,
    cell_h: f32,
) {
    if board.pieces.is_empty() {
        return;
    }
    let gap = Gap::scatter(cell_w, cell_h);
    let (rmin_x, rmin_y, rmax_x, rmax_y) = scatter_reserve(setup, cols, rows);
    let reserve = Aabb {
        min_x: rmin_x,
        min_y: rmin_y,
        max_x: rmax_x,
        max_y: rmax_y,
    };
    let origin = ((rmin_x + rmax_x) / 2.0, (rmin_y + rmax_y) / 2.0);

    let mut groups = collect_groups(board, cols, rows, cell_w, cell_h);
    // Give groups sitting on the center a tiny deterministic offset so a ray exists.
    for group in &mut groups {
        let (_, _, dist) = ray_dir(group.cx, group.cy, origin, group.id);
        if dist <= 1.0 {
            let (ux, uy, _) = ray_dir(group.cx, group.cy, origin, group.id);
            translate_group(&mut board.pieces, &group.members, ux * 2.0, uy * 2.0);
        }
    }
    refresh_centroids(&board.pieces, &mut groups, cell_w, cell_h);
    expand_until_clear(&mut board.pieces, &mut groups, origin, cell_w, cell_h, gap);
    push_clear_of_reserve(
        &mut board.pieces,
        &mut groups,
        origin,
        reserve,
        cell_w,
        cell_h,
        gap,
    );
    expand_until_clear(&mut board.pieces, &mut groups, origin, cell_w, cell_h, gap);
    compact_along_rays(
        &mut board.pieces,
        &mut groups,
        origin,
        reserve,
        cell_w,
        cell_h,
        gap,
    );

    let mut seen = HashSet::new();
    for piece in &mut board.pieces {
        if seen.insert(piece.piece_index) {
            piece.rev = piece.rev.wrapping_add(1);
        }
    }
}

#[cfg(test)]
mod tests;
