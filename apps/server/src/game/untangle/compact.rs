use super::expand::ray_dir;
use super::geom::{Aabb, Gap, translate_group};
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
    gap: Gap,
) {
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
                let hits_other = group_hits_others(pieces, groups, index, cell_w, cell_h, gap);
                let hits_reserve = !exempt
                    && group_hits_reserve(pieces, &groups[index], cell_w, cell_h, reserve, gap);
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

/// Slide non-exempt groups that still sit in the start reserve outward along
/// their rays until they clear the padded center.
pub(super) fn push_clear_of_reserve(
    pieces: &mut [PieceState],
    groups: &mut [Group],
    origin: (f32, f32),
    reserve: Aabb,
    cell_w: f32,
    cell_h: f32,
    gap: Gap,
) {
    let max_push = (reserve.max_x - reserve.min_x)
        + (reserve.max_y - reserve.min_y)
        + cell_w
        + cell_h
        + gap.x
        + gap.y;
    for index in 0..groups.len() {
        refresh_centroids(pieces, groups, cell_w, cell_h);
        let (cx, cy, exempt, members) = {
            let group = &groups[index];
            (group.cx, group.cy, group.exempt, group.members.clone())
        };
        if exempt || !group_hits_reserve(pieces, &groups[index], cell_w, cell_h, reserve, gap) {
            continue;
        }
        let (ux, uy, _) = ray_dir(cx, cy, origin, groups[index].id);
        let snapshot: Vec<(usize, i32, i32)> = members
            .iter()
            .filter_map(|&i| pieces.get(i).map(|p| (i, p.x_q, p.y_q)))
            .collect();
        let mut hi = cell_w.max(cell_h).max(8.0);
        loop {
            restore_members(pieces, &snapshot);
            translate_group(pieces, &members, ux * hi, uy * hi);
            if !group_hits_reserve(pieces, &groups[index], cell_w, cell_h, reserve, gap)
                || hi >= max_push
            {
                break;
            }
            hi = (hi * 1.5).min(max_push);
        }
        let mut lo = 0.0_f32;
        for _ in 0..14 {
            let mid = (lo + hi) / 2.0;
            restore_members(pieces, &snapshot);
            translate_group(pieces, &members, ux * mid, uy * mid);
            if group_hits_reserve(pieces, &groups[index], cell_w, cell_h, reserve, gap) {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        restore_members(pieces, &snapshot);
        translate_group(pieces, &members, ux * hi, uy * hi);
    }
    refresh_centroids(pieces, groups, cell_w, cell_h);
}
