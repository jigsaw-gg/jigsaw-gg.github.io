//! Sine ease-in-out for the untangle motion. `t` is 0 at the old pose and 1
//! at the packed pose. The curve starts and ends at rest, with the fastest
//! travel in the middle.

use std::f32::consts::PI;

/// Duration of the server-side untangle motion.
pub const UNTANGLE_ANIM_MS: u64 = 1_000;

/// How often the room writes an in-between pose while that motion runs.
pub const UNTANGLE_ANIM_TICK_MS: u64 = 20;

/// Ease-in-out sine. `t` outside 0..1 is clamped.
pub fn ease_in_out_sine(t: f32) -> f32 {
    let t = t.clamp(0.0, 1.0);
    0.5 - 0.5 * (PI * t).cos()
}

/// Linear blend of two quantized coordinates at eased progress `t`.
pub fn lerp_q(from: i32, to: i32, t: f32) -> i32 {
    let from = from as f32;
    let to = to as f32;
    (from + (to - from) * t).round() as i32
}

#[cfg(test)]
mod tests {
    use super::{ease_in_out_sine, lerp_q};

    #[test]
    fn sine_ease_starts_and_ends_at_rest() {
        assert_eq!(ease_in_out_sine(0.0), 0.0);
        assert_eq!(ease_in_out_sine(1.0), 1.0);
        assert!((ease_in_out_sine(0.5) - 0.5).abs() < 1e-6);
        // Near the ends the curve barely moves; the middle covers more ground.
        let early = ease_in_out_sine(0.1) - ease_in_out_sine(0.0);
        let mid = ease_in_out_sine(0.55) - ease_in_out_sine(0.45);
        let late = ease_in_out_sine(1.0) - ease_in_out_sine(0.9);
        assert!(early < mid);
        assert!(late < mid);
        assert!(early < 0.05);
        assert!(late < 0.05);
    }

    #[test]
    fn lerp_hits_the_endpoints() {
        assert_eq!(lerp_q(10, 40, 0.0), 10);
        assert_eq!(lerp_q(10, 40, 1.0), 40);
        assert_eq!(lerp_q(10, 40, 0.5), 25);
    }
}
