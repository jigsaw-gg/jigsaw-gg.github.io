mod reserve;
mod rng;

use self::reserve::reserve_around_image;
use self::rng::{mix_seed, mulberry32, quantize};
use super::layout::slots_around_reserve;
use crate::game::constants::{ROTATION_SALT, SCATTER_SALT, SLOT_GAP, SLOT_JITTER};
use crate::proto::game::v1::{BoardSnapshot, PieceState, PuzzleSetup};

/// Center clearing left empty at game start, in board pixels.
pub fn scatter_reserve(setup: &PuzzleSetup, cols: u32, rows: u32) -> (f32, f32, f32, f32) {
    let layout = scatter_layout(setup, cols, rows);
    (
        -layout.reserve_w / 2.0 + layout.shift_x,
        -layout.reserve_h / 2.0 + layout.shift_y,
        layout.reserve_w / 2.0 + layout.shift_x,
        layout.reserve_h / 2.0 + layout.shift_y,
    )
}

struct ScatterLayout {
    cell_w: f32,
    cell_h: f32,
    reserve_w: f32,
    reserve_h: f32,
    shift_x: f32,
    shift_y: f32,
    slots: Vec<(f32, f32)>,
}

fn scatter_layout(setup: &PuzzleSetup, cols: u32, rows: u32) -> ScatterLayout {
    let n = (cols * rows) as usize;
    let cell_w = setup.image_width as f32 / cols as f32;
    let cell_h = setup.image_height as f32 / rows as f32;
    let gap_x = cell_w * SLOT_GAP;
    let gap_y = cell_h * SLOT_GAP;
    let pad = 8.0_f32;
    let margin_x = pad + cell_w * (SLOT_JITTER / 2.0);
    let margin_y = pad + cell_h * (SLOT_JITTER / 2.0);

    let (reserve_w, reserve_h) = reserve_around_image(
        cols as f32 * cell_w,
        rows as f32 * cell_h,
        cell_w,
        cell_h,
        setup.seed,
    );
    let slots = slots_around_reserve(n, reserve_w, reserve_h, cell_w, cell_h, gap_x, gap_y);

    let mut min_x = -reserve_w / 2.0;
    let mut min_y = -reserve_h / 2.0;
    let mut max_x = reserve_w / 2.0;
    let mut max_y = reserve_h / 2.0;
    for slot in &slots {
        min_x = min_x.min(slot.0);
        min_y = min_y.min(slot.1);
        max_x = max_x.max(slot.0 + cell_w);
        max_y = max_y.max(slot.1 + cell_h);
    }
    ScatterLayout {
        cell_w,
        cell_h,
        reserve_w,
        reserve_h,
        shift_x: margin_x - min_x,
        shift_y: margin_y - min_y,
        slots,
    }
}

/// Deterministic initial board (simplified port of client `scatterPieces`).
pub fn initial_board(setup: &PuzzleSetup, cols: u32, rows: u32) -> BoardSnapshot {
    let n = (cols * rows) as usize;
    let layout = scatter_layout(setup, cols, rows);
    let cell_w = layout.cell_w;
    let cell_h = layout.cell_h;
    let shift_x = layout.shift_x;
    let shift_y = layout.shift_y;
    let slots = layout.slots;

    let mut rng = mulberry32(mix_seed(setup.seed, SCATTER_SALT));

    let mut order: Vec<u32> = (0..n as u32).collect();
    for i in (1..order.len()).rev() {
        let j = (rng() * (i as f32 + 1.0)).floor() as usize;
        order.swap(i, j.min(i));
    }
    if order.len() > 1 && order.iter().enumerate().all(|(i, &id)| id == i as u32) {
        order.swap(0, 1);
    }

    // A separate stream keeps the scatter sequence, and so every position,
    // identical to a game without rotation.
    let mut turn_rng = mulberry32(mix_seed(setup.seed, ROTATION_SALT));
    let mut pieces = Vec::with_capacity(n);
    for piece_index in 0..n as u32 {
        let slot_i = order.iter().position(|&id| id == piece_index).unwrap_or(0);
        let (sx, sy) = slots.get(slot_i).copied().unwrap_or((0.0, 0.0));
        let jitter_x = (rng() - 0.5) * cell_w * SLOT_JITTER;
        let jitter_y = (rng() - 0.5) * cell_h * SLOT_JITTER;
        pieces.push(PieceState {
            piece_index,
            x_q: quantize(sx + shift_x + jitter_x),
            y_q: quantize(sy + shift_y + jitter_y),
            group_id: piece_index,
            rev: 1,
            rotation: if setup.rotation_enabled {
                ((turn_rng() * 4.0).floor() as u32).min(3)
            } else {
                0
            },
            last_commit_player_id: String::new(),
            connected_by_player_id: String::new(),
        });
    }

    BoardSnapshot {
        board_rev: 1,
        pieces,
        edge_fixed: false,
        edge_group_id: 0,
    }
}
