use crate::game::constants::MOTION_Q;

pub(super) fn mix_seed(seed: u32, salt: u32) -> u32 {
    let mixed = seed.wrapping_mul(0x9e3779b1) ^ salt;
    if mixed == 0 { 1 } else { mixed }
}

pub(super) fn mulberry32(seed: u32) -> impl FnMut() -> f32 {
    let mut state = if seed == 0 { 0x6d2b79f5 } else { seed };
    move || {
        state = state.wrapping_add(0x6d2b79f5);
        let mut t = (state ^ (state >> 15)).wrapping_mul(1 | state);
        t = (t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t))) ^ t;
        ((t ^ (t >> 14)) as f32) / 4294967296.0
    }
}

pub(super) fn quantize(px: f32) -> i32 {
    (px * MOTION_Q as f32).round() as i32
}

/// Client `mixSeed`: `(seed ^ salt) * 0x9e3779b1`, never zero.
pub(super) fn client_mix_seed(seed: u32, salt: u32) -> u32 {
    let mixed = (seed ^ salt).wrapping_mul(0x9e3779b1);
    if mixed == 0 { 1 } else { mixed }
}

/// One client `mulberry32` draw in f64, so the corner-ray turn matches JS.
pub(super) fn client_unit(seed: u32) -> f64 {
    let mut state = if seed == 0 { 0x6d2b79f5 } else { seed };
    state = state.wrapping_add(0x6d2b79f5);
    let mut t = (state ^ (state >> 15)).wrapping_mul(1 | state);
    t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
    f64::from(t ^ (t >> 14)) / 4294967296.0
}
