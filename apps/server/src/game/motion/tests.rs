use super::*;
use crate::game::constants::TRAJECTORY_IDLE_CLAMP_MS;

fn sample(absolute: bool, anchor: bool, hide: bool, x_px: f32, y_px: f32) -> MotionSample {
    MotionSample {
        hide,
        anchor,
        absolute,
        x_q: quantize(x_px),
        y_q: quantize(y_px),
        dt_ms: 16,
        vx_q: 0,
        vy_q: 0,
        ax_q: 0,
        ay_q: 0,
        client_time_ms: 0,
    }
}

#[test]
fn relative_without_basis_is_ignored() {
    let mut t = Trajectory::default();
    t.push_sample(&sample(false, false, false, 10.0, 20.0), 1.0);
    assert!(!t.has_sample);
    assert!(t.to_sample().hide);
}

#[test]
fn absolute_then_relative_accumulates() {
    let mut t = Trajectory::default();
    t.push_sample(&sample(true, false, false, 100.0, 50.0), 1.0);
    t.push_sample(&sample(false, false, false, 5.0, -2.0), 2.0);
    assert!(t.has_sample);
    // Relative deltas resolve against the prior knot basis immediately.
    assert!((t.basis_x - 105.0).abs() < 1e-3);
    assert!((t.basis_y - 48.0).abs() < 1e-3);
    // Finish correction before trajectory idle-clamp stops the blend (~180 ms).
    t.advance_to(2.0 + 100.0);
    assert!((t.x - 105.0).abs() < 1e-3);
    assert!((t.y - 48.0).abs() < 1e-3);
}

#[test]
fn anchor_forces_absolute_even_when_absolute_false() {
    let mut t = Trajectory::default();
    // Would be ignored as relative without basis if anchor were not absolute.
    t.push_sample(&sample(false, true, false, 40.0, 60.0), 1.0);
    assert!(t.has_sample);
    assert!((t.x - 40.0).abs() < 1e-3);
    assert!((t.y - 60.0).abs() < 1e-3);
}

#[test]
fn broadcast_resting_keeps_integrated_pose_when_ingress_stale() {
    let mut t = Trajectory::default();
    t.push_sample(&sample(true, false, false, 1960.0, 1060.0), 1_000.0);
    t.vx = 400.0;
    t.advance_to(1_250.0);
    t.vx = 0.0;
    t.vy = 0.0;
    t.ingress_x = 800.0;
    t.ingress_y = 2050.0;
    let (resting, stale) =
        t.broadcast_sample(1_000.0 + crate::game::constants::MOTION_INGRESS_STALE_MS + 50.0);
    assert!(stale);
    assert!((dequantize(resting.x_q) - t.x).abs() < 1e-2);
    assert!((dequantize(resting.y_q) - t.y).abs() < 1e-2);
}

#[test]
fn broadcast_parks_when_ingress_stale() {
    let mut t = Trajectory::default();
    t.push_sample(&sample(true, false, false, 0.0, 0.0), 1_000.0);
    t.vx = 320.0;
    t.vy = 0.0;
    t.advance_to(1_150.0);
    let (live, stale) = t.broadcast_sample(1_150.0);
    assert!(!stale);
    assert!((dequantize(live.x_q) - t.x).abs() < 1e-3);

    let (parked, stale) =
        t.broadcast_sample(1_000.0 + crate::game::constants::MOTION_INGRESS_STALE_MS + 1.0);
    assert!(stale);
    let mid = (t.ingress_x + t.x) * 0.5;
    assert!((dequantize(parked.x_q) - mid).abs() < 1e-2);
    assert_eq!(parked.vx_q, 0);
}

#[test]
fn hide_clears_basis_so_relative_needs_absolute_again() {
    let mut t = Trajectory::default();
    t.push_sample(&sample(true, false, false, 10.0, 10.0), 1.0);
    t.push_sample(&sample(true, false, true, 0.0, 0.0), 2.0);
    assert!(!t.has_sample);
    assert!(t.hide);
    t.push_sample(&sample(false, false, false, 3.0, 3.0), 3.0);
    assert!(!t.has_sample);
    t.push_sample(&sample(true, false, false, 7.0, 8.0), 4.0);
    assert!(t.has_sample);
    assert!((t.x - 7.0).abs() < 1e-3);
    assert!((t.y - 8.0).abs() < 1e-3);
}

#[test]
fn downlink_sample_is_always_absolute() {
    let mut t = Trajectory::default();
    t.push_sample(&sample(true, false, false, 1.0, 2.0), 1.0);
    let out = t.to_sample();
    assert!(out.absolute);
    assert!(!out.hide);
}

#[test]
fn snap_absolute_replaces_pose_and_velocity() {
    let mut t = Trajectory::default();
    t.push_sample(&sample(true, false, false, 1.0, 2.0), 1.0);
    let out = t.snap_absolute(40.0, -5.0, 12.0, -3.0, 50.0);
    assert!(!out.hide);
    assert!(out.absolute);
    assert!((t.x - 40.0).abs() < 1e-3);
    assert!((t.y - (-5.0)).abs() < 1e-3);
    assert!((t.vx - 12.0).abs() < 1e-3);
    assert!((t.vy - (-3.0)).abs() < 1e-3);
    assert!(t.has_sample);
}

#[test]
fn idle_clamp_stops_extrapolation() {
    let mut t = Trajectory::default();
    let mut moving = sample(true, false, false, 0.0, 0.0);
    moving.vx_q = quantize(400.0);
    t.push_sample(&moving, 0.0);
    let x0 = t.x;
    t.advance_to(50.0);
    assert!(t.x > x0 + 1.0);
    let x_after_motion = t.x;
    t.advance_to(50.0 + TRAJECTORY_IDLE_CLAMP_MS + 1.0);
    assert!((t.x - x_after_motion).abs() < 1e-3);
    assert!(t.vx.abs() < 1e-3 && t.vy.abs() < 1e-3);
}
