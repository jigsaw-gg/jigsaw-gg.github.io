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
    silence.begin(t0 + Duration::from_secs(5), geom, 600.0, &[]);
    assert!(silence.world_silent(t0 + Duration::from_secs(5)));
    assert!(silence.sample(t0 + Duration::from_secs(6)).is_none());

    let mut haul = ScenarioDriver::from_code(VisualScenario::SilenceHaul as i32).unwrap();
    haul.note_piece_move(t0);
    assert!(haul.begin_due(t0));
    haul.begin(t0, geom, 800.0, &[(0, 50.0, 40.0), (1, 150.0, 40.0)]);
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
