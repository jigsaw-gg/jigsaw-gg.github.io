use std::time::{Duration, Instant};

use super::script::{
    BoardGeom, GRAB_MOVE_MS, GRAB_SKEW_MS, HOLD_MS, PACKET_LOSS_MOVE_MS, SINE_MS, ScriptPose,
    ZIG_LEG_MS, board_geom, script,
};
use super::{ScenarioDriver, ScenarioSample, StormLink, known_code};
use crate::game::constants::MOTION_Q;
use crate::proto::game::v1::{PieceState, VisualScenario};

fn piece(index: u32, x: f32, y: f32) -> PieceState {
    PieceState {
        piece_index: index,
        x_q: (x * MOTION_Q as f32).round() as i32,
        y_q: (y * MOTION_Q as f32).round() as i32,
        group_id: index,
        rev: 1,
        rotation: 0,
        last_commit_player_id: String::new(),
        connected_by_player_id: String::new(),
    }
}

fn layout() -> BoardGeom {
    // Cells are 100×80. Centers: (50,40), (550,50), (55,440), (530,430), (60,240).
    board_geom(
        &[
            piece(0, 0.0, 0.0),
            piece(1, 500.0, 10.0),
            piece(2, 5.0, 400.0),
            piece(3, 480.0, 390.0),
            piece(4, 10.0, 200.0),
        ],
        100.0,
        80.0,
    )
}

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
}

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
    driver.begin(t0, geom);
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

#[test]
fn reconnect_storm_follows_sez3s_attach_gaps() {
    use super::storm::{ATTACH_MS, CLAIM_MS, STALE_HELD_MS, drop_at};

    assert_eq!(ATTACH_MS.len(), 32);
    assert!((ATTACH_MS[31] - 105_840.0).abs() < 1e-3);
    assert!((drop_at(1) - (ATTACH_MS[1] - 1_500.0)).abs() < 1e-3);
    // 10.36 s then 10.76 s: drop just after the earlier attach, not 1.5 s earlier.
    assert!((drop_at(3) - (ATTACH_MS[2] + 50.0)).abs() < 1e-3);

    let geom = layout();
    let mut driver = ScenarioDriver::from_code(VisualScenario::ReconnectStorm as i32).unwrap();
    let t0 = Instant::now();
    driver.begin(t0, geom);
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
