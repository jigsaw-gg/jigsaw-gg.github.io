use std::time::{Duration, Instant};

use super::super::ScenarioDriver;
use super::layout;
use crate::proto::game::v1::VisualScenario;

#[test]
fn silence_scenarios_arm_on_the_first_piece_move() {
    let geom = layout();
    let t0 = Instant::now();
    let mut silence = ScenarioDriver::from_code(VisualScenario::ServerSilence as i32).unwrap();
    silence.arm(t0);
    assert!(!silence.begin_due(t0 + Duration::from_secs(10)));
    silence.note_piece_move(t0);
    assert!(!silence.begin_due(t0 + Duration::from_secs(4)));
    assert!(silence.begin_due(t0 + Duration::from_secs(5)));
    silence.begin(t0 + Duration::from_secs(5), geom, 600.0, &[], 100.0, 80.0);
    assert!(silence.world_silent(t0 + Duration::from_secs(5)));
    assert!(silence.sample(t0 + Duration::from_secs(6)).is_none());

    let mut haul = ScenarioDriver::from_code(VisualScenario::SilenceHaul as i32).unwrap();
    haul.note_piece_move(t0);
    assert!(haul.begin_due(t0));
    haul.begin(
        t0,
        geom,
        800.0,
        &[(0, 50.0, 40.0), (1, 150.0, 40.0)],
        100.0,
        80.0,
    );
    assert!(!haul.world_silent(t0 + Duration::from_secs(4)));
    assert!(haul.world_silent(t0 + Duration::from_secs(5)));
    assert!(haul.world_silent(t0 + Duration::from_secs(19)));
    assert!(!haul.world_silent(t0 + Duration::from_secs(20)));
    let first = haul.sample(t0).unwrap();
    let grab = first.grab.expect("haul claim");
    assert!(grab.claim);
    assert_eq!(grab.piece_index, 0);
    let dragged = haul.sample(t0 + Duration::from_millis(1_500)).unwrap();
    assert!(dragged.x > 50.0);
}

#[test]
fn release_hold_claims_the_top_left_unheld_piece_and_keeps_holding() {
    let geom = layout();
    let t0 = Instant::now();
    let mut driver = ScenarioDriver::from_code(VisualScenario::ReleaseHold as i32).unwrap();
    driver.arm(t0);
    assert!(!driver.begin_due(t0 + Duration::from_secs(10)));
    driver.note_piece_move(t0);
    assert!(driver.begin_due(t0));
    driver.begin(
        t0,
        geom,
        800.0,
        &[(2, 55.0, 440.0), (0, 50.0, 40.0), (4, 60.0, 240.0)],
        100.0,
        80.0,
    );
    let first = driver.sample(t0).unwrap();
    let grab = first.grab.expect("hold claim");
    assert!(grab.claim);
    assert!(!grab.release);
    assert_eq!(grab.piece_index, 0);
    assert!((first.x - 100.0).abs() < 1e-3);
    assert!((first.y - 80.0).abs() < 1e-3);
    let dragged = driver.sample(t0 + Duration::from_millis(800)).unwrap();
    let held = dragged.grab.expect("dragging").held.expect("held knot");
    assert!(held.x > 50.0);
    assert!((held.y - 40.0).abs() < 1e-3);
    assert!((dragged.x - (held.x + 50.0)).abs() < 1e-3);
    assert!((dragged.y - 80.0).abs() < 1e-3);
    assert!(!dragged.grab.expect("dragging").release);
    let parked = driver.sample(t0 + Duration::from_secs(3)).unwrap();
    let grab = parked.grab.expect("still holding");
    assert!(!grab.claim);
    assert!(!grab.release);
    let rest = grab.held.expect("parked");
    assert!((rest.x - 100.0).abs() < 1e-3);
    assert!((rest.y - 40.0).abs() < 1e-3);
    assert!((parked.x - 150.0).abs() < 1e-3);
    assert!((parked.y - 80.0).abs() < 1e-3);
}
