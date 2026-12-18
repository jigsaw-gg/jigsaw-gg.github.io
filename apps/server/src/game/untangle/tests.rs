use super::*;
use crate::game::constants::MOTION_Q;
use crate::game::grid::{choose_grid, initial_board, scatter_reserve};
use geom::{Gap, inflate, overlaps, piece_aabb, quant};

fn setup() -> PuzzleSetup {
    PuzzleSetup {
        image_url: "https://example.test/p.png".into(),
        image_width: 600,
        image_height: 500,
        piece_count: 30,
        seed: 42,
        rotation_enabled: false,
    }
}

fn session_setup() -> PuzzleSetup {
    PuzzleSetup {
        image_url: "https://example.test/p.png".into(),
        image_width: 1050,
        image_height: 1247,
        piece_count: 30,
        seed: 3_602_842_677,
        rotation_enabled: false,
    }
}

fn any_overlap(board: &BoardSnapshot, cell_w: f32, cell_h: f32, gap: Gap) -> bool {
    let (pad_x, pad_y) = gap.pad();
    for i in 0..board.pieces.len() {
        for j in (i + 1)..board.pieces.len() {
            let a = &board.pieces[i];
            let b = &board.pieces[j];
            if a.group_id == b.group_id {
                continue;
            }
            if overlaps(
                inflate(piece_aabb(a, cell_w, cell_h), pad_x, pad_y),
                inflate(piece_aabb(b, cell_w, cell_h), pad_x, pad_y),
            ) {
                return true;
            }
        }
    }
    false
}

fn slack_gap(gap: Gap) -> Gap {
    Gap {
        x: (gap.x - 1.0).max(0.0),
        y: (gap.y - 1.0).max(0.0),
    }
}

#[test]
fn stacked_pieces_separate_and_keep_a_gap() {
    let setup = setup();
    let (cols, rows) = choose_grid(setup.piece_count, setup.image_width, setup.image_height);
    let mut board = initial_board(&setup, cols, rows);
    let cell_w = setup.image_width as f32 / cols as f32;
    let cell_h = setup.image_height as f32 / rows as f32;
    for piece in &mut board.pieces {
        piece.x_q = 100 * MOTION_Q;
        piece.y_q = 100 * MOTION_Q;
    }
    untangle_board(&mut board, &setup, cols, rows, cell_w, cell_h);
    let gap = slack_gap(Gap::scatter(cell_w, cell_h));
    assert!(!any_overlap(&board, cell_w, cell_h, gap));
}

#[test]
fn session_board_keeps_scatter_spacing_after_untangle() {
    let setup = session_setup();
    let (cols, rows) = choose_grid(setup.piece_count, setup.image_width, setup.image_height);
    let mut board = initial_board(&setup, cols, rows);
    let cell_w = setup.image_width as f32 / cols as f32;
    let cell_h = setup.image_height as f32 / rows as f32;
    for piece in &mut board.pieces {
        piece.x_q = 100 * MOTION_Q;
        piece.y_q = 100 * MOTION_Q;
    }
    untangle_board(&mut board, &setup, cols, rows, cell_w, cell_h);
    let gap = slack_gap(Gap::scatter(cell_w, cell_h));
    assert!(!any_overlap(&board, cell_w, cell_h, gap));
}

#[test]
fn small_groups_stay_out_of_the_center_reserve() {
    let setup = setup();
    let (cols, rows) = choose_grid(setup.piece_count, setup.image_width, setup.image_height);
    let mut board = initial_board(&setup, cols, rows);
    let cell_w = setup.image_width as f32 / cols as f32;
    let cell_h = setup.image_height as f32 / rows as f32;
    untangle_board(&mut board, &setup, cols, rows, cell_w, cell_h);
    let (min_x, min_y, max_x, max_y) = scatter_reserve(&setup, cols, rows);
    let reserve = Aabb {
        min_x,
        min_y,
        max_x,
        max_y,
    };
    let gap = slack_gap(Gap::scatter(cell_w, cell_h));
    let padded = inflate(reserve, gap.x, gap.y);
    for piece in &board.pieces {
        assert!(
            !overlaps(piece_aabb(piece, cell_w, cell_h), padded),
            "loose piece {} entered the reserve gap",
            piece.piece_index
        );
    }
}

#[test]
fn large_group_may_compact_into_the_center() {
    let setup = setup();
    let (cols, rows) = choose_grid(setup.piece_count, setup.image_width, setup.image_height);
    let mut board = initial_board(&setup, cols, rows);
    let cell_w = setup.image_width as f32 / cols as f32;
    let cell_h = setup.image_height as f32 / rows as f32;
    let take = ((board.pieces.len() as f32) * 0.2).ceil() as usize;
    for piece in board.pieces.iter_mut().take(take) {
        piece.group_id = 0;
    }
    let (min_x, min_y, max_x, max_y) = scatter_reserve(&setup, cols, rows);
    let cx = (min_x + max_x) / 2.0;
    let cy = (min_y + max_y) / 2.0;
    for (i, piece) in board.pieces.iter_mut().take(take).enumerate() {
        piece.x_q = quant(cx + (i as f32) * 4.0);
        piece.y_q = quant(cy);
    }
    untangle_board(&mut board, &setup, cols, rows, cell_w, cell_h);
    let reserve = Aabb {
        min_x,
        min_y,
        max_x,
        max_y,
    };
    let entered = board
        .pieces
        .iter()
        .take(take)
        .any(|piece| overlaps(piece_aabb(piece, cell_w, cell_h), reserve));
    assert!(entered, "large group should be allowed into the center");
}

#[test]
fn singles_left_in_the_center_are_pushed_out() {
    let setup = setup();
    let (cols, rows) = choose_grid(setup.piece_count, setup.image_width, setup.image_height);
    let mut board = initial_board(&setup, cols, rows);
    let cell_w = setup.image_width as f32 / cols as f32;
    let cell_h = setup.image_height as f32 / rows as f32;
    let (min_x, min_y, max_x, max_y) = scatter_reserve(&setup, cols, rows);
    let cx = (min_x + max_x) / 2.0;
    let cy = (min_y + max_y) / 2.0;
    for (i, piece) in board.pieces.iter_mut().take(3).enumerate() {
        piece.x_q = quant(cx + (i as f32) * 6.0);
        piece.y_q = quant(cy + (i as f32) * 4.0);
    }
    untangle_board(&mut board, &setup, cols, rows, cell_w, cell_h);
    let reserve = Aabb {
        min_x,
        min_y,
        max_x,
        max_y,
    };
    let gap = slack_gap(Gap::scatter(cell_w, cell_h));
    let padded = inflate(reserve, gap.x, gap.y);
    for piece in &board.pieces {
        assert!(
            !overlaps(piece_aabb(piece, cell_w, cell_h), padded),
            "loose piece {} stayed in the reserve gap",
            piece.piece_index
        );
    }
    assert!(!any_overlap(&board, cell_w, cell_h, gap));
}
