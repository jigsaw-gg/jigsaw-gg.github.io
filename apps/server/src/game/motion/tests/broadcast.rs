use super::super::*;
use super::{sample, sample_at};
use crate::game::constants::TRAJECTORY_IDLE_CLAMP_MS;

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
fn downlink_sample_is_always_absolute() {
    let mut t = Trajectory::default();
    t.push_sample(&sample(true, false, false, 1.0, 2.0), 1.0);
    let out = t.to_sample();
    assert!(out.absolute);
    assert!(!out.hide);
}

#[test]
fn downlink_carries_the_accepted_knot_clock() {
    let mut t = Trajectory::default();
    t.push_sample(&sample_at(true, false, false, 10.0, 20.0, 1_000), 1_000.0);
    let live = t.to_sample();
    assert_eq!(live.client_time_ms, 1_000);
    assert!((dequantize(live.x_q) - 10.0).abs() < 1e-3);
}

#[test]
fn continuous_samples_follow_the_knot() {
    let mut t = Trajectory::default();
    t.push_sample(&sample_at(true, false, false, 0.0, 0.0, 1), 1_000.0);
    t.push_sample(&sample_at(true, false, false, 120.0, 40.0, 2), 1_030.0);
    t.push_sample(&sample_at(true, false, false, 240.0, 80.0, 3), 1_060.0);
    let out = t.to_sample();
    assert!((dequantize(out.x_q) - 240.0).abs() < 1.0);
    assert!((dequantize(out.y_q) - 80.0).abs() < 1.0);
}

#[test]
fn spaced_samples_still_blend() {
    let mut t = Trajectory::default();
    t.push_sample(&sample_at(true, false, false, 0.0, 0.0, 1), 1_000.0);
    t.push_sample(&sample_at(true, false, false, 400.0, 0.0, 2), 1_100.0);
    let out = t.to_sample();
    assert!(
        dequantize(out.x_q) < 200.0,
        "a gap still blends instead of jumping to the knot"
    );
}

#[test]
fn blended_pose_wears_the_new_knot_clock() {
    let mut t = Trajectory::default();
    t.push_sample(&sample_at(true, false, false, 0.0, 0.0, 1_111), 1_000.0);
    // Far enough from the prediction to blend, close enough that the blend
    // finishes before the idle clamp drops the correction.
    t.push_sample(&sample_at(true, false, false, 1.0, 0.0, 2_222), 1_100.0);
    let (mid, stale) = t.broadcast_sample(1_100.0);
    assert!(!stale);
    assert_eq!(mid.client_time_ms, 2_222);
    assert!(
        dequantize(mid.x_q) < 0.5,
        "blend has not reached the new knot"
    );

    t.advance_to(1_200.0);
    let (done, _) = t.broadcast_sample(1_200.0);
    assert_eq!(done.client_time_ms, 2_222);
    assert!((dequantize(done.x_q) - 1.0).abs() < 1e-2);
}

#[test]
fn parked_midpoint_has_no_mover_clock() {
    let mut t = Trajectory::default();
    t.push_sample(&sample_at(true, false, false, 0.0, 0.0, 3_333), 1_000.0);
    t.vx = 320.0;
    t.advance_to(1_150.0);
    let (parked, stale) =
        t.broadcast_sample(1_000.0 + crate::game::constants::MOTION_INGRESS_STALE_MS + 1.0);
    assert!(stale);
    assert_eq!(parked.client_time_ms, 0);
    let mid = (t.ingress_x + t.x) * 0.5;
    assert!((dequantize(parked.x_q) - mid).abs() < 1e-2);
}

#[test]
fn snap_absolute_clears_mover_clock() {
    let mut t = Trajectory::default();
    t.push_sample(&sample_at(true, false, false, 1.0, 2.0, 4_444), 1.0);
    let out = t.snap_absolute(40.0, -5.0, 12.0, -3.0, 50.0);
    assert_eq!(out.client_time_ms, 0);
    assert_eq!(t.to_sample().client_time_ms, 0);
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
