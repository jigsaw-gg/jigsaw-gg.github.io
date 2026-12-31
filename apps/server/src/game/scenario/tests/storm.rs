use std::time::{Duration, Instant};

use super::super::{ScenarioDriver, ScenarioSample, StormLink};
use super::layout;
use crate::proto::game::v1::VisualScenario;

#[test]
fn reconnect_storm_follows_sez3s_attach_gaps() {
    use super::super::storm::{ATTACH_MS, CLAIM_MS, STALE_HELD_MS, drop_at};

    assert_eq!(ATTACH_MS.len(), 32);
    assert!((ATTACH_MS[31] - 105_840.0).abs() < 1e-3);
    assert!((drop_at(1) - (ATTACH_MS[1] - 1_500.0)).abs() < 1e-3);
    // 10.36 s then 10.76 s: drop just after the earlier attach, not 1.5 s earlier.
    assert!((drop_at(3) - (ATTACH_MS[2] + 50.0)).abs() < 1e-3);

    let geom = layout();
    let mut driver = ScenarioDriver::from_code(VisualScenario::ReconnectStorm as i32).unwrap();
    let t0 = Instant::now();
    driver.begin(t0, geom, 600.0, &[], 100.0, 80.0);
    let mut elapsed = 0.0;

    let first = driver.sample(t0).unwrap();
    assert!(first.send_cursor);
    assert_eq!(first.link, StormLink::Stay);

    let dropped = advance_storm(&mut driver, t0, &mut elapsed, drop_at(1));
    assert_eq!(dropped.link, StormLink::Drop);
    assert!(!dropped.send_cursor);

    let attached = advance_storm(&mut driver, t0, &mut elapsed, ATTACH_MS[1]);
    assert_eq!(attached.link, StormLink::Attach);
    assert!(attached.send_cursor);

    let claim = advance_storm(&mut driver, t0, &mut elapsed, CLAIM_MS);
    let grab = claim.grab.expect("claim");
    assert!(grab.claim);
    assert_eq!(grab.piece_index, geom.left_top_index);
    assert!((claim.x - geom.left_top.0).abs() < 0.05);
    assert!((claim.y - geom.left_top.1).abs() < 0.05);
    let held = grab.held.expect("held");
    assert!((held.x - claim.x).abs() < 0.05);
    assert!((held.y - claim.y).abs() < 0.05);

    let stale = advance_storm(&mut driver, t0, &mut elapsed, STALE_HELD_MS[3]);
    assert!(stale.stale_held);

    let leave = advance_storm(&mut driver, t0, &mut elapsed, ATTACH_MS[31] + 10_000.0);
    assert_eq!(leave.link, StormLink::Leave);
    assert!(
        driver
            .sample(t0 + Duration::from_millis((ATTACH_MS[31] + 10_100.0) as u64))
            .is_none()
    );
}

fn advance_storm(
    driver: &mut ScenarioDriver,
    t0: Instant,
    elapsed: &mut f32,
    target_ms: f32,
) -> ScenarioSample {
    while *elapsed + 10.0 < target_ms {
        *elapsed += 10.0;
        drain_storm_links(driver, t0, *elapsed);
    }
    *elapsed = target_ms;
    let at = t0 + Duration::from_millis(target_ms as u64);
    driver.sample(at).expect("storm still live")
}

fn drain_storm_links(driver: &mut ScenarioDriver, t0: Instant, elapsed_ms: f32) {
    let at = t0 + Duration::from_millis(elapsed_ms as u64);
    loop {
        let Some(sample) = driver.sample(at) else {
            return;
        };
        match sample.link {
            StormLink::Drop | StormLink::Attach => continue,
            StormLink::Leave | StormLink::Stay => return,
        }
    }
}
