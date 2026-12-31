mod attach;
mod fix_edge;
mod helpers;
mod merge;
mod release;
mod release_hold;
mod rotate;
mod untangle;
mod untangle_anim;
mod win;

pub(super) use super::command::handle_command;
pub(super) use super::{PlayerOut, RoomCommand};
pub(super) use helpers::*;

#[test]
fn visual_scenario_waits_for_a_pointer_then_places_the_bot() {
    use super::tick::tick_once;
    use crate::game::constants::MOTION_Q;
    use crate::game::scenario::{SCENARIO_BOT_ID, ScenarioDriver, board_geom};
    use crate::proto::game::v1::{CursorUpdate, MotionSample, client_envelope};

    let mut st = room(false);
    st.scenario = ScenarioDriver::from_code(1);
    let mut world = attach_world(&mut st, "human");
    let _ = world_ticks(&mut world);

    tick_once(&mut st);
    assert!(
        world_ticks(&mut world)
            .iter()
            .all(|tick| tick.players.iter().all(|p| p.player_id != SCENARIO_BOT_ID))
    );

    send(
        &mut st,
        "human",
        client_envelope::Body::Cursor(CursorUpdate {
            motion: Some(MotionSample {
                hide: false,
                absolute: true,
                x_q: 64,
                y_q: 64,
                ..Default::default()
            }),
        }),
    );
    tick_once(&mut st);
    assert!(
        world_ticks(&mut world)
            .iter()
            .all(|tick| tick.players.iter().all(|p| p.player_id != SCENARIO_BOT_ID)),
        "bot must wait out the 3s delay"
    );

    st.scenario.as_mut().unwrap().expire_delay_for_test();
    tick_once(&mut st);
    let ticks = world_ticks(&mut world);
    let tick = ticks.last().expect("tick after the delay");
    let pose = tick
        .players
        .iter()
        .find(|p| p.player_id == SCENARIO_BOT_ID)
        .expect("scenario bot");
    let cursor = pose.cursor.as_ref().unwrap();
    assert!(!cursor.hide);
    let geom = board_geom(&st.board.pieces, st.cell_w, st.cell_h);
    let x = cursor.x_q as f32 / MOTION_Q as f32;
    let y = cursor.y_q as f32 / MOTION_Q as f32;
    assert!((x - geom.left_top.0).abs() < 0.05);
    assert!((y - geom.left_top.1).abs() < 0.05);
}

#[test]
fn grab_skew_claims_before_the_held_sample() {
    use super::tick::tick_once;
    use crate::game::constants::MOTION_Q;
    use crate::game::scenario::{SCENARIO_BOT_ID, ScenarioDriver, board_geom};
    use crate::proto::game::v1::{CursorUpdate, MotionSample, VisualScenario, client_envelope};

    let mut st = room(false);
    st.scenario = ScenarioDriver::from_code(VisualScenario::GrabSkew as i32);
    let mut world = attach_world(&mut st, "human");
    let _ = world_ticks(&mut world);
    send(
        &mut st,
        "human",
        client_envelope::Body::Cursor(CursorUpdate {
            motion: Some(MotionSample {
                hide: false,
                absolute: true,
                x_q: 64,
                y_q: 64,
                client_time_ms: 10,
                ..Default::default()
            }),
        }),
    );
    st.scenario.as_mut().unwrap().expire_delay_for_test();
    tick_once(&mut st);
    let ticks = world_ticks(&mut world);
    let tick = ticks.last().expect("tick after the delay");
    let geom = board_geom(&st.board.pieces, st.cell_w, st.cell_h);
    let hold = tick
        .holdings
        .iter()
        .find(|h| h.player_id == SCENARIO_BOT_ID)
        .expect("bot claim");
    assert_eq!(hold.anchor_piece_index, geom.left_top_index);
    let pose = tick
        .players
        .iter()
        .find(|p| p.player_id == SCENARIO_BOT_ID)
        .expect("bot pose");
    let cursor = pose.cursor.as_ref().unwrap();
    assert!(!cursor.hide);
    let x = cursor.x_q as f32 / MOTION_Q as f32;
    let y = cursor.y_q as f32 / MOTION_Q as f32;
    assert!((x - geom.left_top.0).abs() < 0.05);
    assert!((y - geom.left_top.1).abs() < 0.05);
    let held = pose.held.as_ref().unwrap();
    assert!(held.hide, "held sample waits until the drag");
}

#[test]
fn repaired_cursor_pushes_a_pose_before_the_board_tick() {
    use std::time::Instant;

    use crate::proto::game::v1::{CursorUpdate, MotionSample, client_envelope};

    let mut st = room(false);
    let mut world = attach_world(&mut st, "mover");
    let _ = world_ticks(&mut world);

    send(
        &mut st,
        "mover",
        client_envelope::Body::Cursor(CursorUpdate {
            motion: Some(MotionSample {
                hide: false,
                absolute: true,
                x_q: 320,
                y_q: 64,
                client_time_ms: 42,
                ..Default::default()
            }),
        }),
    );
    let ticks = world_ticks(&mut world);
    assert_eq!(ticks.len(), 1, "pose tick without a board tick");
    let tick = &ticks[0];
    assert!(tick.piece_deltas.is_empty());
    assert_eq!(tick.tick_id, 1);
    let pose = tick
        .players
        .iter()
        .find(|p| p.player_id == "mover")
        .expect("mover pose");
    let cursor = pose.cursor.as_ref().unwrap();
    assert_eq!(cursor.x_q, 320);
    assert_eq!(cursor.y_q, 64);
    assert_eq!(cursor.client_time_ms, 42);

    st.relay_last_pose_push = Some(Instant::now());
    send(
        &mut st,
        "mover",
        client_envelope::Body::Cursor(CursorUpdate {
            motion: Some(MotionSample {
                hide: false,
                absolute: true,
                x_q: 640,
                y_q: 64,
                client_time_ms: 50,
                ..Default::default()
            }),
        }),
    );
    assert!(
        world_ticks(&mut world).is_empty(),
        "a second sample inside 20 ms stays on the trajectory until the next push"
    );
}

#[test]
fn repaired_cursor_does_not_push_when_extra_poses_are_off() {
    use crate::proto::game::v1::{CursorUpdate, MotionSample, client_envelope};

    let mut st = room_extra(false, false);
    let mut world = attach_world(&mut st, "mover");
    let _ = world_ticks(&mut world);
    send(
        &mut st,
        "mover",
        client_envelope::Body::Cursor(CursorUpdate {
            motion: Some(MotionSample {
                hide: false,
                absolute: true,
                x_q: 320,
                y_q: 64,
                client_time_ms: 42,
                ..Default::default()
            }),
        }),
    );
    assert!(world_ticks(&mut world).is_empty());
}

#[test]
fn reconnect_storm_hides_the_bot_on_drop_and_restores_it_on_attach() {
    use std::time::Duration;

    use super::tick::tick_once;
    use crate::game::scenario::{SCENARIO_BOT_ID, ScenarioDriver};
    use crate::proto::game::v1::{CursorUpdate, MotionSample, VisualScenario, client_envelope};

    let mut st = room(false);
    st.scenario = ScenarioDriver::from_code(VisualScenario::ReconnectStorm as i32);
    let mut world = attach_world(&mut st, "human");
    let _ = world_ticks(&mut world);
    send(
        &mut st,
        "human",
        client_envelope::Body::Cursor(CursorUpdate {
            motion: Some(MotionSample {
                hide: false,
                absolute: true,
                x_q: 64,
                y_q: 64,
                ..Default::default()
            }),
        }),
    );
    st.scenario.as_mut().unwrap().expire_delay_for_test();
    tick_once(&mut st);
    let _ = world_ticks(&mut world);
    assert!(
        st.snapshot_players()
            .iter()
            .any(|p| p.player_id == SCENARIO_BOT_ID && p.online)
    );

    st.scenario
        .as_mut()
        .unwrap()
        .rewind_live_for_test(Duration::from_millis(4_670));
    tick_once(&mut st);
    let dropped = world_ticks(&mut world);
    assert!(
        st.snapshot_players()
            .iter()
            .any(|p| p.player_id == SCENARIO_BOT_ID && !p.online)
    );
    assert!(
        dropped
            .last()
            .is_some_and(|tick| tick.players.iter().all(|p| p.player_id != SCENARIO_BOT_ID)),
        "dropped bot stays off the pose list"
    );

    st.scenario
        .as_mut()
        .unwrap()
        .rewind_live_for_test(Duration::from_millis(6_170));
    tick_once(&mut st);
    let attached = world_ticks(&mut world);
    assert!(
        st.snapshot_players()
            .iter()
            .any(|p| p.player_id == SCENARIO_BOT_ID && p.online)
    );
    let pose = attached
        .last()
        .and_then(|tick| tick.players.iter().find(|p| p.player_id == SCENARIO_BOT_ID))
        .expect("reattached bot pose");
    assert!(!pose.cursor.as_ref().unwrap().hide);
}

#[test]
fn release_hold_bot_drags_the_top_left_piece_right_and_keeps_holding() {
    use std::time::Duration;

    use super::tick::tick_once;
    use crate::game::constants::MOTION_Q;
    use crate::game::scenario::{SCENARIO_BOT_ID, ScenarioDriver};
    use crate::proto::game::v1::VisualScenario;

    let mut st = room(false);
    st.scenario = ScenarioDriver::from_code(VisualScenario::ReleaseHold as i32);
    let mut world = attach_world(&mut st, "human");
    let _ = world_ticks(&mut world);

    let target = st
        .board
        .pieces
        .iter()
        .min_by(|a, b| {
            a.y_q
                .cmp(&b.y_q)
                .then(a.x_q.cmp(&b.x_q))
                .then(a.piece_index.cmp(&b.piece_index))
        })
        .cloned()
        .expect("piece");
    let mover = st
        .board
        .pieces
        .iter()
        .find(|piece| piece.piece_index != target.piece_index)
        .map(|piece| piece.piece_index)
        .expect("second piece");
    claim(&mut st, "human", mover);
    tick_once(&mut st);
    st.scenario
        .as_mut()
        .unwrap()
        .rewind_live_for_test(Duration::from_secs(2));
    tick_once(&mut st);

    let hold = st
        .holdings
        .values()
        .find(|hold| hold.player_id == SCENARIO_BOT_ID)
        .expect("bot hold");
    assert_eq!(hold.anchor_piece_index, target.piece_index);

    let ticks = world_ticks(&mut world);
    let tick = ticks.last().expect("tick after the drag");
    let pose = tick
        .players
        .iter()
        .find(|p| p.player_id == SCENARIO_BOT_ID)
        .expect("bot pose");
    let held = pose.held.as_ref().expect("held");
    assert!(!held.hide);
    let held_x = held.x_q as f32 / MOTION_Q as f32;
    let held_y = held.y_q as f32 / MOTION_Q as f32;
    let origin_x = target.x_q as f32 / MOTION_Q as f32;
    let origin_y = target.y_q as f32 / MOTION_Q as f32;
    assert!((held_x - (origin_x + st.cell_w * 0.5)).abs() < 0.05);
    assert!((held_y - origin_y).abs() < 0.05);
    let cursor = pose.cursor.as_ref().expect("cursor");
    let cursor_x = cursor.x_q as f32 / MOTION_Q as f32;
    let cursor_y = cursor.y_q as f32 / MOTION_Q as f32;
    assert!((cursor_x - (held_x + st.cell_w * 0.5)).abs() < 0.05);
    assert!((cursor_y - (held_y + st.cell_h * 0.5)).abs() < 0.05);
}
