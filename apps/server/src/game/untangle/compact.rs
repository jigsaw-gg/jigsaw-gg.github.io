use super::expand::ray_dir;
use super::geom::{Aabb, translate_group};
use super::groups::{Group, group_hits_others, group_hits_reserve, refresh_centroids};
use crate::proto::game::v1::PieceState;

const STEP_EPS: f32 = 0.35;

fn restore_members(pieces: &mut [PieceState], snapshot: &[(usize, i32, i32)]) {
    for &(index, x_q, y_q) in snapshot {
        if let Some(piece) = pieces.get_mut(index) {
            piece.x_q = x_q;
            piece.y_q = y_q;
        }
    }
}

pub(super) fn compact_along_rays(
    pieces: &mut [PieceState],
    groups: &mut [Group],
    origin: (f32, f32),
    reserve: Aabb,
    cell_w: f32,
    cell_h: f32,
    gap: f32,
) {
    let pad = gap / 2.0;
    for _ in 0..48 {
        let mut moved = false;
        let mut order: Vec<usize> = (0..groups.len()).collect();
        order.sort_by(|&a, &b| {
            let da = {
                let g = &groups[a];
                let dx = g.cx - origin.0;
                let dy = g.cy - origin.1;
                dx * dx + dy * dy
            };
            let db = {
                let g = &groups[b];
                let dx = g.cx - origin.0;
                let dy = g.cy - origin.1;
                dx * dx + dy * dy
            };
            da.partial_cmp(&db).unwrap_or(std::cmp::Ordering::Equal)
        });
        for index in order {
            refresh_centroids(pieces, groups, cell_w, cell_h);
            let (cx, cy, exempt, members) = {
                let group = &groups[index];
                (group.cx, group.cy, group.exempt, group.members.clone())
            };
            let (ux, uy, dist) = ray_dir(cx, cy, origin, groups[index].id);
            if dist < STEP_EPS {
                continue;
            }
            let mut lo = 0.0_f32;
            let mut hi = dist;
            let snapshot: Vec<(usize, i32, i32)> = members
                .iter()
                .filter_map(|&i| pieces.get(i).map(|p| (i, p.x_q, p.y_q)))
                .collect();
            for _ in 0..14 {
                let mid = (lo + hi) / 2.0;
                restore_members(pieces, &snapshot);
                translate_group(pieces, &members, -ux * mid, -uy * mid);
                let hits_other = group_hits_others(pieces, groups, index, cell_w, cell_h, pad);
                let hits_reserve =
                    !exempt && group_hits_reserve(pieces, &groups[index], cell_w, cell_h, reserve);
                if hits_other || hits_reserve {
                    hi = mid;
                } else {
                    lo = mid;
                }
            }
            restore_members(pieces, &snapshot);
            if lo > STEP_EPS {
                translate_group(pieces, &members, -ux * lo, -uy * lo);
                moved = true;
            }
        }
        if !moved {
            break;
        }
    }
}
