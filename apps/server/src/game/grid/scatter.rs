use super::layout::slots_around_reserve;
use crate::game::constants::{
    MOTION_Q, RESERVE_RATIO, ROTATION_SALT, SCATTER_SALT, SLOT_GAP, SLOT_JITTER,
};
use crate::proto::game::v1::{BoardSnapshot, PieceState, PuzzleSetup};

fn mix_seed(seed: u32, salt: u32) -> u32 {
    let mixed = seed.wrapping_mul(0x9e3779b1) ^ salt;
    if mixed == 0 { 1 } else { mixed }
}

fn mulberry32(seed: u32) -> impl FnMut() -> f32 {
    let mut state = if seed == 0 { 0x6d2b79f5 } else { seed };
    move || {
        state = state.wrapping_add(0x6d2b79f5);
        let mut t = (state ^ (state >> 15)).wrapping_mul(1 | state);
        t = (t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t))) ^ t;
        ((t ^ (t >> 14)) as f32) / 4294967296.0
    }
}

fn quantize(px: f32) -> i32 {
    (px * MOTION_Q as f32).round() as i32
}

/// Deterministic initial board (simplified port of client `scatterPieces`).
pub fn initial_board(setup: &PuzzleSetup, cols: u32, rows: u32) -> BoardSnapshot {
    let n = (cols * rows) as usize;
    let cell_w = setup.image_width as f32 / cols as f32;
    let cell_h = setup.image_height as f32 / rows as f32;
    let gap_x = cell_w * SLOT_GAP;
    let gap_y = cell_h * SLOT_GAP;
    let pad = 8.0_f32;
    let margin_x = pad + cell_w * (SLOT_JITTER / 2.0);
    let margin_y = pad + cell_h * (SLOT_JITTER / 2.0);

    let image_area = (cols as f32 * cell_w * rows as f32 * cell_h).max(1.0);
    let reserve_w = (image_area * RESERVE_RATIO).sqrt();
    let reserve_h = reserve_w / RESERVE_RATIO;

    let mut rng = mulberry32(mix_seed(setup.seed, SCATTER_SALT));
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
    let shift_x = margin_x - min_x;
    let shift_y = margin_y - min_y;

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
    }
}
