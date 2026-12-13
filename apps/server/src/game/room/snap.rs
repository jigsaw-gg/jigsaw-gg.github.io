use std::collections::HashSet;

use super::RoomState;
use crate::game::constants::MOTION_Q;
use crate::game::rotation::turn_offset;

pub(super) fn groups_are_adjacent(cols: u32, a: &[u32], b: &[u32]) -> bool {
    let set_b: HashSet<u32> = b.iter().copied().collect();
    for &idx in a {
        let col = idx % cols;
        let row = idx / cols;
        let neighbors = [
            if col > 0 { Some(idx - 1) } else { None },
            if col + 1 < cols { Some(idx + 1) } else { None },
            if row > 0 { Some(idx - cols) } else { None },
            Some(idx + cols),
        ];
        for n in neighbors.into_iter().flatten() {
            if set_b.contains(&n) {
                return true;
            }
        }
    }
    false
}

/// Smallest distance from the joined-neighbours layout over adjacent pairs, with
/// group `a` shifted by `shift_a` and both groups at `rotation`.
pub(super) fn nearest_neighbor_gap(
    st: &RoomState,
    a: &[u32],
    shift_a: (i32, i32),
    b: &[u32],
    rotation: u32,
) -> i32 {
    let cell_w_q = (st.cell_w * MOTION_Q as f32) as i32;
    let cell_h_q = (st.cell_h * MOTION_Q as f32) as i32;
    let mut best = i32::MAX;
    for &ia in a {
        let Some(pa) = st.piece(ia) else { continue };
        let ax = pa.x_q.wrapping_add(shift_a.0);
        let ay = pa.y_q.wrapping_add(shift_a.1);
        let ca = ia % st.cols;
        let ra = ia / st.cols;
        for &ib in b {
            let cb = ib % st.cols;
            let rb = ib / st.cols;
            let dc = ca as i32 - cb as i32;
            let dr = ra as i32 - rb as i32;
            if dc.abs() + dr.abs() != 1 {
                continue;
            }
            let Some(pb) = st.piece(ib) else { continue };
            // Expected offset in the solved layout, turned with the pieces.
            let (expect_x, expect_y) = turn_offset(
                (cb as i32 - ca as i32) * cell_w_q,
                (rb as i32 - ra as i32) * cell_h_q,
                rotation,
            );
            let dx = pb.x_q.wrapping_sub(ax).wrapping_sub(expect_x);
            let dy = pb.y_q.wrapping_sub(ay).wrapping_sub(expect_y);
            let gap = dx.saturating_abs().saturating_add(dy.saturating_abs());
            best = best.min(gap);
        }
    }
    best
}
