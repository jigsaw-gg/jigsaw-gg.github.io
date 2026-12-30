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
}

#[test]
fn seating_leaves_other_pieces_where_they_are() {
    let setup = setup();
    let (cols, rows) = choose_grid(setup.piece_count, setup.image_width, setup.image_height);
    let cell_w = setup.image_width as f32 / cols as f32;
    let cell_h = setup.image_height as f32 / rows as f32;
    let mut board = initial_board(&setup, cols, rows);
    assemble_border(&mut board, cols, rows, 0);
    let (ox, oy) = table_center(&setup, cols, rows);
    let loose = board
        .pieces
        .iter_mut()
        .find(|piece| !is_border_piece(piece.piece_index, cols, rows))
        .unwrap();
    loose.x_q = ((ox - cell_w / 2.0) * crate::game::constants::MOTION_Q as f32).round() as i32;
    loose.y_q = ((oy - cell_h / 2.0) * crate::game::constants::MOTION_Q as f32).round() as i32;
    let before: Vec<(u32, i32, i32)> = board
        .pieces
        .iter()
        .filter(|piece| !is_border_piece(piece.piece_index, cols, rows))
        .map(|piece| (piece.piece_index, piece.x_q, piece.y_q))
        .collect();
    seat_assembled_edge(&mut board, &setup, cols, rows, cell_w, cell_h).unwrap();
    let after: Vec<(u32, i32, i32)> = board
        .pieces
        .iter()
        .filter(|piece| !is_border_piece(piece.piece_index, cols, rows))
        .map(|piece| (piece.piece_index, piece.x_q, piece.y_q))
        .collect();
    assert_eq!(after, before);
    assert!(board.edge_fixed);
}

#[test]
fn a_loose_piece_can_stay_on_the_fixed_edge() {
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
    let parked = (loose.piece_index, loose.x_q, loose.y_q);
    refresh_fixed_group(&mut board, cols, rows);
    let kept = board
        .pieces
        .iter()
        .find(|piece| piece.piece_index == parked.0)
        .unwrap();
    assert_eq!((kept.x_q, kept.y_q), (parked.1, parked.2));
    assert!(board.edge_fixed);
}
