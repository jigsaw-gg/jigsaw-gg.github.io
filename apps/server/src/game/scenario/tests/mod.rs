use crate::game::constants::MOTION_Q;
use crate::proto::game::v1::PieceState;

use super::script::{BoardGeom, board_geom};

mod driver;
mod link;
mod scripts;
mod storm;

pub(super) fn piece(index: u32, x: f32, y: f32) -> PieceState {
    PieceState {
        piece_index: index,
        x_q: (x * MOTION_Q as f32).round() as i32,
        y_q: (y * MOTION_Q as f32).round() as i32,
        group_id: index,
        rev: 1,
        rotation: 0,
        last_commit_player_id: String::new(),
        connected_by_player_id: String::new(),
    }
}

pub(super) fn layout() -> BoardGeom {
    // Cells are 100×80. Centers: (50,40), (550,50), (55,440), (530,430), (60,240).
    board_geom(
        &[
            piece(0, 0.0, 0.0),
            piece(1, 500.0, 10.0),
            piece(2, 5.0, 400.0),
            piece(3, 480.0, 390.0),
            piece(4, 10.0, 200.0),
        ],
        100.0,
        80.0,
    )
}
