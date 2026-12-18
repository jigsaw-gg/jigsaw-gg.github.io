use std::collections::HashMap;

use super::geom::{Aabb, Gap, group_centroid, inflate, overlaps, piece_aabb};
use crate::proto::game::v1::{BoardSnapshot, PieceState};

const LARGE_GROUP_FRACTION: f32 = 0.15;
const EDGE_RUN_FRACTION: f32 = 0.30;

pub(super) struct Group {
    pub id: u32,
    pub members: Vec<usize>,
    pub cx: f32,
    pub cy: f32,
    pub exempt: bool,
}

fn longest_edge_run(mut occupied: Vec<u32>) -> u32 {
    if occupied.is_empty() {
        return 0;
    }
    occupied.sort_unstable();
    occupied.dedup();
    let mut best = 1;
    let mut run = 1;
    for pair in occupied.windows(2) {
        if pair[1] == pair[0] + 1 {
            run += 1;
            best = best.max(run);
        } else {
            run = 1;
        }
    }
    best
}

fn group_is_exempt(members: &[u32], total: usize, cols: u32, rows: u32) -> bool {
    if total > 0 && (members.len() as f32) > LARGE_GROUP_FRACTION * total as f32 {
        return true;
    }
    let mut top = Vec::new();
    let mut bottom = Vec::new();
    let mut left = Vec::new();
    let mut right = Vec::new();
    for &index in members {
        let col = index % cols.max(1);
        let row = index / cols.max(1);
        if row == 0 {
            top.push(col);
        }
        if rows > 0 && row + 1 == rows {
            bottom.push(col);
        }
        if col == 0 {
            left.push(row);
        }
        if cols > 0 && col + 1 == cols {
            right.push(row);
        }
    }
    let top_run = longest_edge_run(top) as f32;
    let bottom_run = longest_edge_run(bottom) as f32;
    let left_run = longest_edge_run(left) as f32;
    let right_run = longest_edge_run(right) as f32;
    (cols > 0 && top_run / cols as f32 >= EDGE_RUN_FRACTION)
        || (cols > 0 && bottom_run / cols as f32 >= EDGE_RUN_FRACTION)
        || (rows > 0 && left_run / rows as f32 >= EDGE_RUN_FRACTION)
        || (rows > 0 && right_run / rows as f32 >= EDGE_RUN_FRACTION)
}

pub(super) fn collect_groups(
    board: &BoardSnapshot,
    cols: u32,
    rows: u32,
    cell_w: f32,
    cell_h: f32,
) -> Vec<Group> {
    let mut by_id: HashMap<u32, Vec<usize>> = HashMap::new();
    for (index, piece) in board.pieces.iter().enumerate() {
        by_id.entry(piece.group_id).or_default().push(index);
    }
    let total = board.pieces.len();
    let mut groups: Vec<Group> = by_id
        .into_iter()
        .map(|(id, members)| {
            let piece_ids: Vec<u32> = members
                .iter()
                .filter_map(|&i| board.pieces.get(i).map(|p| p.piece_index))
                .collect();
            let (cx, cy) = group_centroid(&board.pieces, &members, cell_w, cell_h);
            Group {
                id,
                members,
                cx,
                cy,
                exempt: group_is_exempt(&piece_ids, total, cols, rows),
            }
        })
        .collect();
    groups.sort_by_key(|g| g.id);
    groups
}

pub(super) fn groups_overlap(
    pieces: &[PieceState],
    groups: &[Group],
    cell_w: f32,
    cell_h: f32,
    gap: Gap,
) -> bool {
    let (pad_x, pad_y) = gap.pad();
    for i in 0..groups.len() {
        for j in (i + 1)..groups.len() {
            if groups_pair_overlap(pieces, &groups[i], &groups[j], cell_w, cell_h, pad_x, pad_y) {
                return true;
            }
        }
    }
    false
}

fn groups_pair_overlap(
    pieces: &[PieceState],
    a: &Group,
    b: &Group,
    cell_w: f32,
    cell_h: f32,
    pad_x: f32,
    pad_y: f32,
) -> bool {
    for &ia in &a.members {
        let Some(pa) = pieces.get(ia) else { continue };
        let aa = inflate(piece_aabb(pa, cell_w, cell_h), pad_x, pad_y);
        for &ib in &b.members {
            let Some(pb) = pieces.get(ib) else { continue };
            let bb = inflate(piece_aabb(pb, cell_w, cell_h), pad_x, pad_y);
            if overlaps(aa, bb) {
                return true;
            }
        }
    }
    false
}

pub(super) fn group_hits_others(
    pieces: &[PieceState],
    groups: &[Group],
    group_index: usize,
    cell_w: f32,
    cell_h: f32,
    gap: Gap,
) -> bool {
    let Some(group) = groups.get(group_index) else {
        return false;
    };
    let (pad_x, pad_y) = gap.pad();
    for (index, other) in groups.iter().enumerate() {
        if index == group_index {
            continue;
        }
        if groups_pair_overlap(pieces, group, other, cell_w, cell_h, pad_x, pad_y) {
            return true;
        }
    }
    false
}

pub(super) fn group_hits_reserve(
    pieces: &[PieceState],
    group: &Group,
    cell_w: f32,
    cell_h: f32,
    reserve: Aabb,
    gap: Gap,
) -> bool {
    let padded = inflate(reserve, gap.x, gap.y);
    for &index in &group.members {
        let Some(piece) = pieces.get(index) else {
            continue;
        };
        if overlaps(piece_aabb(piece, cell_w, cell_h), padded) {
            return true;
        }
    }
    false
}

pub(super) fn refresh_centroids(
    pieces: &[PieceState],
    groups: &mut [Group],
    cell_w: f32,
    cell_h: f32,
) {
    for group in groups.iter_mut() {
        let (cx, cy) = group_centroid(pieces, &group.members, cell_w, cell_h);
        group.cx = cx;
        group.cy = cy;
    }
}
