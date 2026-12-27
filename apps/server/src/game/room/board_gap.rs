use std::collections::HashMap;

use super::RoomState;
use crate::game::constants::{MOTION_Q, SNAP_FRACTION};
use crate::game::rotation::turn_offset;
use crate::otel;
use crate::proto::game::v1::PieceState;

const SIDES: [(i32, i32); 4] = [(1, 0), (-1, 0), (0, 1), (0, -1)];

#[derive(Clone, Debug, PartialEq)]
struct GapHit {
    max_gap_q: i32,
    piece_index: u32,
    neighbor_index: u32,
    group_id: u32,
    col: u32,
    row: u32,
    neighbor_col: u32,
    neighbor_row: u32,
    rotation: u32,
    piece_x_q: i32,
    piece_y_q: i32,
    neighbor_x_q: i32,
    neighbor_y_q: i32,
    connected_by_player_id: String,
}

/// Snap window used by `board_gap`, in motion quanta.
pub(super) fn snap_gap_q(st: &RoomState) -> i32 {
    let snap_px = st.cell_w.max(st.cell_h) * SNAP_FRACTION;
    (snap_px * MOTION_Q as f32).round() as i32
}

/// Worst joined-neighbor gap among `groups` on `pieces`. Zero when none of
/// those groups has a grid neighbor pair.
pub(super) fn worst_gap_q_for_groups(
    st: &RoomState,
    groups: &std::collections::HashSet<u32>,
    pieces: &[PieceState],
) -> i32 {
    if groups.is_empty() {
        return 0;
    }
    let filtered: Vec<PieceState> = pieces
        .iter()
        .filter(|piece| groups.contains(&piece.group_id))
        .cloned()
        .collect();
    scan_pieces(&filtered, st.cols, st.rows, st.cell_w, st.cell_h)
        .map(|hit| hit.max_gap_q)
        .unwrap_or(0)
}

/// Record the worst intra-group neighbor gap on the authoritative board.
/// Attach, merge, release, rotate, and untangle always emit. Ticks emit only
/// when a hole is larger than the snap window. Client telemetry opt-in is
/// irrelevant: this span is produced by the room.
pub(super) fn note_board_gap(st: &mut RoomState, source: &'static str, player_id: Option<&str>) {
    if source == "tick" && super::untangle_anim::animating(st) {
        return;
    }
    let snap_px = st.cell_w.max(st.cell_h) * SNAP_FRACTION;
    let snap_q = (snap_px * MOTION_Q as f32).round() as i32;
    let hit = scan_intra_group_gaps(st);
    let max_gap_q = hit.as_ref().map(|h| h.max_gap_q).unwrap_or(0);
    let max_gap_px = max_gap_q as f32 / MOTION_Q as f32;
    let hole = max_gap_q > snap_q;
    if source == "tick" && !hole {
        return;
    }
    if source == "tick" {
        let key = format!("{source}:{}:{max_gap_q}", st.board.board_rev);
        if st.last_board_gap_key == key {
            return;
        }
        st.last_board_gap_key = key;
    }

    let mut group_sizes: HashMap<u32, usize> = HashMap::new();
    for piece in &st.board.pieces {
        *group_sizes.entry(piece.group_id).or_insert(0) += 1;
    }
    let grouped_pieces = st
        .board
        .pieces
        .iter()
        .filter(|p| group_sizes.get(&p.group_id).copied().unwrap_or(0) > 1)
        .count();

    let _guard = otel::board_gap_span().entered();
    match player_id {
        Some(pid) => otel::record_room_actor(&st.game_id, pid),
        None => otel::record_game_id(&st.game_id),
    }
    let empty = GapHit {
        max_gap_q: 0,
        piece_index: 0,
        neighbor_index: 0,
        group_id: 0,
        col: 0,
        row: 0,
        neighbor_col: 0,
        neighbor_row: 0,
        rotation: 0,
        piece_x_q: 0,
        piece_y_q: 0,
        neighbor_x_q: 0,
        neighbor_y_q: 0,
        connected_by_player_id: String::new(),
    };
    let hit = hit.unwrap_or(empty);
    otel::record_board_gap(otel::BoardGap {
        source,
        board_rev: st.board.board_rev,
        max_gap_q,
        max_gap_px,
        snap_q,
        snap_px,
        hole,
        piece_index: hit.piece_index,
        neighbor_index: hit.neighbor_index,
        group_id: hit.group_id,
        col: hit.col,
        row: hit.row,
        neighbor_col: hit.neighbor_col,
        neighbor_row: hit.neighbor_row,
        rotation: hit.rotation,
        piece_x_q: hit.piece_x_q,
        piece_y_q: hit.piece_y_q,
        neighbor_x_q: hit.neighbor_x_q,
        neighbor_y_q: hit.neighbor_y_q,
        connected_by_player_id: &hit.connected_by_player_id,
        grouped_pieces,
    });
}

fn scan_intra_group_gaps(st: &RoomState) -> Option<GapHit> {
    scan_pieces(&st.board.pieces, st.cols, st.rows, st.cell_w, st.cell_h)
}

fn scan_pieces(
    pieces: &[PieceState],
    cols: u32,
    rows: u32,
    cell_w: f32,
    cell_h: f32,
) -> Option<GapHit> {
    if cols == 0 || rows == 0 {
        return None;
    }
    let cell_w_q = (cell_w * MOTION_Q as f32).round() as i32;
    let cell_h_q = (cell_h * MOTION_Q as f32).round() as i32;
    let by_index: HashMap<u32, &PieceState> = pieces.iter().map(|p| (p.piece_index, p)).collect();
    let mut worst: Option<GapHit> = None;
    for piece in pieces {
        let col = piece.piece_index % cols;
        let row = piece.piece_index / cols;
        for (dc, dr) in SIDES {
            let nc = col as i32 + dc;
            let nr = row as i32 + dr;
            if nc < 0 || nr < 0 || nc >= cols as i32 || nr >= rows as i32 {
                continue;
            }
            let neighbor_index = nr as u32 * cols + nc as u32;
            if neighbor_index <= piece.piece_index {
                continue;
            }
            let Some(neighbor) = by_index.get(&neighbor_index) else {
                continue;
            };
            if neighbor.group_id != piece.group_id {
                continue;
            }
            let (expect_x, expect_y) = turn_offset(dc * cell_w_q, dr * cell_h_q, piece.rotation);
            let dx = neighbor.x_q.wrapping_sub(piece.x_q).wrapping_sub(expect_x);
            let dy = neighbor.y_q.wrapping_sub(piece.y_q).wrapping_sub(expect_y);
            let gap = ((dx as f32).hypot(dy as f32)).round() as i32;
            if worst.as_ref().is_none_or(|w| gap > w.max_gap_q) {
                worst = Some(GapHit {
                    max_gap_q: gap,
                    piece_index: piece.piece_index,
                    neighbor_index,
                    group_id: piece.group_id,
                    col,
                    row,
                    neighbor_col: nc as u32,
                    neighbor_row: nr as u32,
                    rotation: piece.rotation,
                    piece_x_q: piece.x_q,
                    piece_y_q: piece.y_q,
                    neighbor_x_q: neighbor.x_q,
                    neighbor_y_q: neighbor.y_q,
                    connected_by_player_id: if piece.connected_by_player_id.is_empty() {
                        neighbor.connected_by_player_id.clone()
                    } else {
                        piece.connected_by_player_id.clone()
                    },
                });
            }
        }
    }
    worst
}

#[cfg(test)]
mod tests {
    use super::*;

    fn piece(index: u32, x_q: i32, y_q: i32, group_id: u32) -> PieceState {
        PieceState {
            piece_index: index,
            x_q,
            y_q,
            group_id,
            rev: 1,
            rotation: 0,
            last_commit_player_id: String::new(),
            connected_by_player_id: "P1".into(),
        }
    }

    #[test]
    fn joined_neighbors_with_no_offset_have_zero_gap() {
        let pieces = vec![piece(0, 0, 0, 0), piece(1, 320, 0, 0)];
        let hit = scan_pieces(&pieces, 2, 1, 10.0, 10.0).expect("joined pair");
        assert_eq!(hit.max_gap_q, 0);
        assert_eq!(hit.piece_index, 0);
        assert_eq!(hit.neighbor_index, 1);
    }

    #[test]
    fn shifted_neighbor_reports_the_hole() {
        // cell 10px * 32 = 320q. Neighbor sits 64q (2px) too far right.
        let pieces = vec![piece(0, 0, 0, 0), piece(1, 384, 0, 0)];
        let hit = scan_pieces(&pieces, 2, 1, 10.0, 10.0).expect("joined pair");
        assert_eq!(hit.max_gap_q, 64);
        assert_eq!(hit.col, 0);
        assert_eq!(hit.neighbor_col, 1);
    }

    #[test]
    fn unjoined_neighbors_are_ignored() {
        let pieces = vec![piece(0, 0, 0, 0), piece(1, 800, 0, 1)];
        assert!(scan_pieces(&pieces, 2, 1, 10.0, 10.0).is_none());
    }
}
