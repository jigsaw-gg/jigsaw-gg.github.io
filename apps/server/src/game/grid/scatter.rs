use super::layout::slots_around_reserve;
use crate::game::constants::{
    MOTION_Q, RAY_ANGLE_EPS, RAY_TURN_DEG, RESERVE_SALT, ROTATION_SALT, SCATTER_SALT, SLOT_GAP,
    SLOT_JITTER,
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

/// Client `mixSeed`: `(seed ^ salt) * 0x9e3779b1`, never zero.
fn client_mix_seed(seed: u32, salt: u32) -> u32 {
    let mixed = (seed ^ salt).wrapping_mul(0x9e3779b1);
    if mixed == 0 { 1 } else { mixed }
}

/// One client `mulberry32` draw in f64, so the corner-ray turn matches JS.
fn client_unit(seed: u32) -> f64 {
    let mut state = if seed == 0 { 0x6d2b79f5 } else { seed };
    state = state.wrapping_add(0x6d2b79f5);
    let mut t = (state ^ (state >> 15)).wrapping_mul(1 | state);
    t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
    f64::from(t ^ (t >> 14)) / 4294967296.0
}

/// Empty center for the initial scatter (client `reserveAroundImage`).
/// A1 keeps the image area, with a seeded corner-ray turn of ±5°.
/// The returned box is A1 scaled up, still at A1's ratio, until the
/// assembled image fits and one piece still fits between that image and
/// the nearest starting piece.
fn reserve_around_image(
    image_w: f32,
    image_h: f32,
    cell_w: f32,
    cell_h: f32,
    seed: u32,
) -> (f32, f32) {
    let width = f64::from(image_w).max(1.0);
    let height = f64::from(image_h).max(1.0);
    let area = width * height;
    let unit = client_unit(client_mix_seed(seed, RESERVE_SALT));
    let turn = (unit * 2.0 - 1.0) * f64::from(RAY_TURN_DEG).to_radians();
    let half_w = width / 2.0;
    let half_h = height / 2.0;
    let dx = half_w * turn.cos() - half_h * turn.sin();
    let dy = half_w * turn.sin() + half_h * turn.cos();
    let phi = dy.abs().atan2(dx.abs()).clamp(
        f64::from(RAY_ANGLE_EPS),
        std::f64::consts::FRAC_PI_2 - f64::from(RAY_ANGLE_EPS),
    );
    let ratio = phi.tan();
    let a1_w = (area / ratio).sqrt();
    let a1_h = a1_w * ratio;
    let gap_x = f64::from(cell_w) * f64::from(SLOT_GAP);
    let gap_y = f64::from(cell_h) * f64::from(SLOT_GAP);
    let need_w = width + 2.0 * (f64::from(cell_w) - gap_x).max(0.0);
    let need_h = height + 2.0 * (f64::from(cell_h) - gap_y).max(0.0);
    let scale = (need_w / a1_w).max(need_h / a1_h);
    ((a1_w * scale) as f32, (a1_h * scale) as f32)
}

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
    }
}

#[cfg(test)]
mod reserve_tests {
    use super::reserve_around_image;

    #[test]
    fn scaled_reserve_fits_image_and_keeps_a1_area() {
        for seed in [1_u32, 42, 99, 12_345] {
            for (width, height) in [
                (600.0, 500.0),
                (1600.0, 900.0),
                (800.0, 800.0),
                (500.0, 900.0),
            ] {
                let cell_w = width / 5.0;
                let cell_h = height / 4.0;
                let (reserve_w, reserve_h) =
                    reserve_around_image(width, height, cell_w, cell_h, seed);
                assert!(reserve_w + 1e-3 >= width);
                assert!(reserve_h + 1e-3 >= height);
                let a1_w = (width * height * reserve_w / reserve_h).sqrt();
                let a1_h = a1_w * reserve_h / reserve_w;
                assert!((a1_w * a1_h - width * height).abs() < 1.0);
                let gap_x = cell_w * crate::game::constants::SLOT_GAP;
                let gap_y = cell_h * crate::game::constants::SLOT_GAP;
                let clear_x = (reserve_w - width) / 2.0 + gap_x;
                let clear_y = (reserve_h - height) / 2.0 + gap_y;
                assert!(clear_x + 1e-2 >= cell_w, "clear x {clear_x} cell {cell_w}");
                assert!(clear_y + 1e-2 >= cell_h, "clear y {clear_y} cell {cell_h}");
                assert_eq!(
                    reserve_around_image(width, height, cell_w, cell_h, seed),
                    (reserve_w, reserve_h)
                );
            }
        }
    }

    #[test]
    fn reserve_matches_client_corner_ray() {
        let (width, height) =
            reserve_around_image(1050.0, 1247.0, 210.0, 1247.0 / 6.0, 1_696_952_925);
        assert!((width - 1234.8).abs() < 0.1, "width {width}");
        assert!((height - 1710.8).abs() < 0.1, "height {height}");
        let (square_w, square_h) = reserve_around_image(800.0, 800.0, 200.0, 200.0, 7);
        assert!((square_w - 1086.2).abs() < 0.1, "square width {square_w}");
        assert!((square_h - 976.0).abs() < 0.1, "square height {square_h}");
    }

    #[test]
    fn different_seeds_can_change_reserve_ratio() {
        let first = reserve_around_image(1600.0, 900.0, 160.0, 150.0, 1);
        let changed = (2..200).any(|seed| {
            let next = reserve_around_image(1600.0, 900.0, 160.0, 150.0, seed);
            (next.0 / next.1 - first.0 / first.1).abs() > 1e-3
        });
        assert!(changed);
    }
}
