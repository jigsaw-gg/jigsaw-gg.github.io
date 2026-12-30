use super::*;
use crate::game::grid::{choose_grid, initial_board};
use crate::proto::game::v1::PuzzleSetup;

fn setup() -> PuzzleSetup {
    PuzzleSetup {
        image_url: "https://example.test/p.png".into(),
        image_width: 800,
        image_height: 600,
        piece_count: 12,
        seed: 4,
        rotation_enabled: true,
    }
}

fn assemble_border(board: &mut BoardSnapshot, cols: u32, rows: u32, group_id: u32) {
    for piece in &mut board.pieces {
        if is_border_piece(piece.piece_index, cols, rows) {
            piece.group_id = group_id;
        }
    }
}

#[test]
fn incomplete_border_is_not_assembled() {
    let setup = setup();
    let (cols, rows) = choose_grid(setup.piece_count, setup.image_width, setup.image_height);
    let board = initial_board(&setup, cols, rows);
    assert_eq!(assembled_edge_group(&board, cols, rows), None);
}

#[test]
fn assembled_border_shares_one_group() {
    let setup = setup();
    let (cols, rows) = choose_grid(setup.piece_count, setup.image_width, setup.image_height);
    let mut board = initial_board(&setup, cols, rows);
    assemble_border(&mut board, cols, rows, 0);
    assert_eq!(assembled_edge_group(&board, cols, rows), Some(0));
}

#[test]
fn seating_puts_center_of_mass_on_the_table_center() {
    let setup = setup();
    let (cols, rows) = choose_grid(setup.piece_count, setup.image_width, setup.image_height);
    let cell_w = setup.image_width as f32 / cols as f32;
    let cell_h = setup.image_height as f32 / rows as f32;
    let mut board = initial_board(&setup, cols, rows);
    assemble_border(&mut board, cols, rows, 0);
    for piece in &mut board.pieces {
        if piece.group_id == 0 {
            piece.rotation = 1;
        }
    }
    let group = seat_assembled_edge(&mut board, &setup, cols, rows, cell_w, cell_h).unwrap();
    assert!(board.edge_fixed);
    assert_eq!(board.edge_group_id, group);
    let members = group_members(&board, group);
    let (cx, cy) = group_centroid(&board, &members, cell_w, cell_h);
    let (ox, oy) = table_center(&setup, cols, rows);
    assert!((cx - ox).abs() < 0.6, "cx={cx} ox={ox}");
    assert!((cy - oy).abs() < 0.6, "cy={cy} oy={oy}");
    assert!(
        board
            .pieces
            .iter()
            .filter(|piece| piece.group_id == group)
            .all(|piece| piece.rotation == 0)
    );
    assert!(!any_overlap_with_fixed(&board, cell_w, cell_h));
}

#[test]
fn overlapping_loose_piece_is_pushed_clear() {
    let setup = setup();
    let (cols, rows) = choose_grid(setup.piece_count, setup.image_width, setup.image_height);
    let cell_w = setup.image_width as f32 / cols as f32;
    let cell_h = setup.image_height as f32 / rows as f32;
    let mut board = initial_board(&setup, cols, rows);
    assemble_border(&mut board, cols, rows, 0);
    seat_assembled_edge(&mut board, &setup, cols, rows, cell_w, cell_h).unwrap();
    let edge = board
        .pieces
        .iter()
        .find(|piece| piece.group_id == 0)
        .unwrap()
        .clone();
    let loose = board
        .pieces
        .iter_mut()
        .find(|piece| piece.group_id != 0)
        .unwrap();
    loose.x_q = edge.x_q;
    loose.y_q = edge.y_q;
    assert!(any_overlap_with_fixed(&board, cell_w, cell_h));
    separate_from_fixed(&mut board, 0, cell_w, cell_h);
    assert!(!any_overlap_with_fixed(&board, cell_w, cell_h));
}

#[test]
fn tab_clearance_counts_as_overlap_with_the_fixed_edge() {
    let setup = setup();
    let (cols, rows) = choose_grid(setup.piece_count, setup.image_width, setup.image_height);
    let cell_w = setup.image_width as f32 / cols as f32;
    let cell_h = setup.image_height as f32 / rows as f32;
    let mut board = initial_board(&setup, cols, rows);
    assemble_border(&mut board, cols, rows, 0);
    seat_assembled_edge(&mut board, &setup, cols, rows, cell_w, cell_h).unwrap();
    let edge = board
        .pieces
        .iter()
        .find(|piece| piece.group_id == 0)
        .unwrap()
        .clone();
    let loose = board
        .pieces
        .iter_mut()
        .find(|piece| piece.group_id != 0)
        .unwrap();
    // Cells miss each other, but the tabs still reach across the gap.
    let gap = cell_h * 0.2;
    loose.x_q = edge.x_q;
    loose.y_q =
        edge.y_q - ((cell_h + gap) * crate::game::constants::MOTION_Q as f32).round() as i32;
    assert!(any_overlap_with_fixed(&board, cell_w, cell_h));
    separate_from_fixed(&mut board, 0, cell_w, cell_h);
    assert!(!any_overlap_with_fixed(&board, cell_w, cell_h));
}
