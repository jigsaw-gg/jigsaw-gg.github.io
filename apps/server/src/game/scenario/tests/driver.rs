use std::time::{Duration, Instant};

use super::super::script::{GRAB_MOVE_MS, GRAB_SKEW_MS, HOLD_MS, script};
use super::super::{ScenarioDriver, known_code};
use super::layout;
use crate::proto::game::v1::VisualScenario;

#[test]
fn unknown_codes_are_not_scenarios() {
    assert_eq!(known_code(0), 0);
    assert_eq!(known_code(99), 0);
    assert!(ScenarioDriver::from_code(0).is_none());
    assert!(ScenarioDriver::from_code(1).is_some());
    assert_eq!(known_code(VisualScenario::ZigZag as i32), 3);
    assert_eq!(known_code(VisualScenario::GrabSkew as i32), 4);
    assert!(ScenarioDriver::from_code(4).is_some());
    assert_eq!(known_code(VisualScenario::ReconnectStorm as i32), 5);
    assert!(ScenarioDriver::from_code(5).is_some());
    assert_eq!(known_code(VisualScenario::SabotageWebtransport as i32), 6);
    assert_eq!(known_code(VisualScenario::ServerSilence as i32), 7);
    assert_eq!(known_code(VisualScenario::SilenceHaul as i32), 8);
    assert!(ScenarioDriver::from_code(8).is_some());
    assert_eq!(known_code(VisualScenario::ReleaseHold as i32), 9);
    assert!(ScenarioDriver::from_code(9).is_some());
}

#[test]
fn arms_then_waits_three_seconds() {
    let mut driver = ScenarioDriver::from_code(1).unwrap();
    let t0 = Instant::now();
    assert!(!driver.begin_due(t0));
    driver.arm(t0);
    assert!(!driver.begin_due(t0 + Duration::from_millis(2_999)));
    assert!(driver.begin_due(t0 + Duration::from_secs(3)));
    driver.arm(t0 + Duration::from_secs(4));
    assert!(driver.begin_due(t0 + Duration::from_secs(3)));
}

#[test]
fn grab_skew_keeps_the_piece_behind_the_cursor() {
    let geom = layout();
    let start = script(VisualScenario::GrabSkew, &geom, 0.0);
    let opening = start.grab.expect("grab");
    assert!(opening.claim);
    assert!(!opening.release);
    assert!(opening.held.is_none());
    assert_eq!(opening.piece_index, geom.left_top_index);
    assert!((start.x - geom.left_top.0).abs() < 1e-3);
    let at_hold = script(VisualScenario::GrabSkew, &geom, HOLD_MS);
    assert!(at_hold.grab.expect("still").held.is_none());

    let elapsed = HOLD_MS + 500.0;
    let cursor = script(VisualScenario::GrabSkew, &geom, elapsed);
    let earlier = script(VisualScenario::GrabSkew, &geom, elapsed - GRAB_SKEW_MS);
    let held = cursor.grab.expect("drag").held.expect("held knot");
    assert!((held.x - earlier.x).abs() < 1e-2);
    assert!((held.y - earlier.y).abs() < 1e-2);
    let lead = (cursor.x - held.x).hypot(cursor.y - held.y);
    assert!(lead > 8.0, "cursor lead {lead} px");
    assert_eq!(held.client_time_ms, (elapsed - GRAB_SKEW_MS).round() as u32);

    let done = script(
        VisualScenario::GrabSkew,
        &geom,
        HOLD_MS + GRAB_MOVE_MS + GRAB_SKEW_MS,
    );
    let end = done.grab.expect("release");
    assert!(end.release);
    assert!(!end.claim);
    assert!((done.x - geom.center.0).abs() < 1e-2);
    assert!((done.y - geom.center.1).abs() < 1e-2);
}
