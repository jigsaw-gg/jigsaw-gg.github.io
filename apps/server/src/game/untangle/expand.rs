use super::geom::quant;
use super::groups::Group;
use crate::proto::game::v1::PieceState;

const MAX_EXPAND: f32 = 64.0;

type GroupOrigin = (f32, f32, Vec<(usize, i32, i32)>);

pub(super) fn ray_dir(cx: f32, cy: f32, origin: (f32, f32), group_id: u32) -> (f32, f32, f32) {
    let dx = cx - origin.0;
    let dy = cy - origin.1;
    let dist = (dx * dx + dy * dy).sqrt();
    if dist < 1.0 {
        let angle = (group_id as f32 + 1.0) * 2.399_963_2;
        return (angle.cos(), angle.sin(), 1.0);
    }
    (dx / dist, dy / dist, dist)
}

fn apply_scale(pieces: &mut [PieceState], origins: &[GroupOrigin], origin: (f32, f32), scale: f32) {
    for (cx, cy, members) in origins {
        let nx = origin.0 + (cx - origin.0) * scale;
        let ny = origin.1 + (cy - origin.1) * scale;
        let dx = nx - cx;
        let dy = ny - cy;
        let dx_q = quant(dx);
        let dy_q = quant(dy);
        for &(index, x_q, y_q) in members {
            if let Some(piece) = pieces.get_mut(index) {
                piece.x_q = x_q.wrapping_add(dx_q);
                piece.y_q = y_q.wrapping_add(dy_q);
            }
        }
    }
}

fn snapshot_origins(pieces: &[PieceState], groups: &[Group]) -> Vec<GroupOrigin> {
    groups
        .iter()
        .map(|group| {
            let members = group
                .members
                .iter()
                .filter_map(|&index| pieces.get(index).map(|piece| (index, piece.x_q, piece.y_q)))
                .collect();
            (group.cx, group.cy, members)
        })
        .collect()
}

pub(super) fn expand_until_clear(
    pieces: &mut [PieceState],
    groups: &mut [Group],
    origin: (f32, f32),
    cell_w: f32,
    cell_h: f32,
    gap: super::geom::Gap,
) {
    let origins = snapshot_origins(pieces, groups);
    if !super::groups::groups_overlap(pieces, groups, cell_w, cell_h, gap) {
        return;
    }
    let mut hi = 1.0_f32;
    loop {
        hi *= 1.35;
        apply_scale(pieces, &origins, origin, hi);
        super::groups::refresh_centroids(pieces, groups, cell_w, cell_h);
        if !super::groups::groups_overlap(pieces, groups, cell_w, cell_h, gap) || hi >= MAX_EXPAND {
            break;
        }
    }
    let mut lo = 1.0_f32;
    for _ in 0..18 {
        let mid = (lo + hi) / 2.0;
        apply_scale(pieces, &origins, origin, mid);
        super::groups::refresh_centroids(pieces, groups, cell_w, cell_h);
        if super::groups::groups_overlap(pieces, groups, cell_w, cell_h, gap) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    apply_scale(pieces, &origins, origin, hi);
    super::groups::refresh_centroids(pieces, groups, cell_w, cell_h);
}
