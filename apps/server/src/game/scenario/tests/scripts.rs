use std::time::{Duration, Instant};

use super::super::ScenarioDriver;
use super::super::script::{HOLD_MS, PACKET_LOSS_MOVE_MS, SINE_MS, ScriptPose, ZIG_LEG_MS, script};
use super::layout;
use crate::proto::game::v1::VisualScenario;

#[test]
fn corners_follow_the_piece_box() {
    let geom = layout();
    assert!((geom.left_top.0 - 50.0).abs() < 1e-3);
    assert!((geom.left_top.1 - 40.0).abs() < 1e-3);
    assert!((geom.right_top.0 - 550.0).abs() < 1e-3);
    assert!((geom.left_bottom.1 - 440.0).abs() < 1e-3);
    assert!((geom.right_bottom.0 - 530.0).abs() < 1e-3);
    assert!((geom.left_middle.0 - 60.0).abs() < 1e-3);
    assert!((geom.left_middle.1 - 240.0).abs() < 1e-3);
    assert!((geom.amplitude - 240.0).abs() < 1e-3);
    assert!((geom.center.0 - 300.0).abs() < 1e-3);
    assert!((geom.center.1 - 240.0).abs() < 1e-3);
    assert!((geom.travel_x - 550.0).abs() < 1e-3);
}

#[test]
fn packet_loss_drops_only_the_first_rest_sample() {
    let geom = layout();
    let kind = VisualScenario::PacketLossFinalRest;
    let held = script(kind, &geom, 0.0);
    assert!(!held.drop_once);
    assert!((held.x - geom.left_top.0).abs() < 1e-3);

    let mid = script(kind, &geom, HOLD_MS + PACKET_LOSS_MOVE_MS * 0.5);
    assert!(!mid.drop_once);
    assert!(mid.x > geom.left_top.0 && mid.x < geom.center.0);

    let rest = script(kind, &geom, HOLD_MS + PACKET_LOSS_MOVE_MS);
    assert!(rest.drop_once);
    assert!((rest.x - geom.center.0).abs() < 1e-3);
    assert!((rest.y - geom.center.1).abs() < 1e-3);
    assert_eq!(rest.vx, 0.0);

    let mut driver = ScenarioDriver::from_code(kind as i32).unwrap();
    let t0 = Instant::now();
    driver.begin(t0, geom, 600.0, &[], 100.0, 80.0);
    let first = driver.sample(t0).unwrap();
    assert!(!first.suppress_outbound);
    let at_rest = driver
        .sample(t0 + Duration::from_millis((HOLD_MS + PACKET_LOSS_MOVE_MS) as u64))
        .unwrap();
    assert!(at_rest.suppress_outbound);
    let again = driver
        .sample(
            t0 + Duration::from_millis((HOLD_MS + PACKET_LOSS_MOVE_MS) as u64)
                + Duration::from_millis(100),
        )
        .unwrap();
    assert!(!again.suppress_outbound);
    assert!((again.x - geom.center.0).abs() < 1e-3);
}

#[test]
fn sine_peaks_at_half_the_vertical_box() {
    let geom = layout();
    let pose = script(
        VisualScenario::SinReconstruct,
        &geom,
        HOLD_MS + SINE_MS * 0.25,
    );
    assert!((pose.y - (geom.left_middle.1 + geom.amplitude)).abs() < 1e-2);
    let mid = script(
        VisualScenario::SinReconstruct,
        &geom,
        HOLD_MS + SINE_MS * 0.5,
    );
    assert!((mid.y - geom.left_middle.1).abs() < 1e-2);
    assert!(mid.x > geom.left_middle.0 && mid.x < geom.travel_x);
    let end = script(VisualScenario::SinReconstruct, &geom, HOLD_MS + SINE_MS);
    assert!(!end.drop_once);
    assert!((end.x - geom.travel_x).abs() < 1e-3);
    assert!((end.y - geom.left_middle.1).abs() < 1e-3);
}

#[test]
fn zig_zag_visits_corners_then_repeats() {
    let geom = layout();
    let kind = VisualScenario::ZigZag;
    let leg = ZIG_LEG_MS;
    let at = |n: f32| script(kind, &geom, HOLD_MS + leg * n);
    let near = |pose: ScriptPose, pt: (f32, f32)| (pose.x - pt.0).hypot(pose.y - pt.1) < 1e-2;
    assert!(near(at(0.0), geom.left_top));
    assert!(near(at(1.0), geom.right_top));
    assert!(near(at(2.0), geom.left_bottom));
    assert!(near(at(3.0), geom.right_bottom));
    assert!(near(at(4.0), geom.left_top));
    let mid_leg = at(0.5);
    assert!(mid_leg.x > geom.left_top.0 && mid_leg.x < geom.right_top.0);
    assert!(mid_leg.vx.abs() > 1.0);
}
