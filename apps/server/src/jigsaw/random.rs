//! Mulberry32 + mixSeed, matching `apps/web/src/jigsaw/random.impl.ts`.

pub fn mulberry32(seed: u32) -> impl FnMut() -> f64 {
    let mut state = if seed == 0 { 0x6d2b79f5 } else { seed };
    move || {
        state = state.wrapping_add(0x6d2b79f5);
        let mut t = (state ^ (state >> 15)).wrapping_mul(1 | state);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    }
}

pub fn mix_seed(seed: u32, salt: u32) -> u32 {
    let mixed = (seed ^ salt).wrapping_mul(0x9e3779b1);
    if mixed == 0 { 1 } else { mixed }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mix_seed_matches_client_imul() {
        // Math.imul((1 ^ 2) >>> 0, 0x9e3779b1) >>> 0
        assert_eq!(mix_seed(1, 2), 0x9e3779b1u32.wrapping_mul(3));
        assert_eq!(mix_seed(0, 0), 1);
    }

    #[test]
    fn mulberry32_is_deterministic() {
        let mut a = mulberry32(42);
        let mut b = mulberry32(42);
        for _ in 0..8 {
            assert_eq!(a(), b());
        }
    }
}
