mod attach;
mod merge;
mod rotate;
mod untangle;

use tokio::sync::{mpsc, oneshot};

use super::input::apply_client_input;
use super::sim::handle_command;
use super::{PlayerOut, RoomCommand, RoomState};
use crate::game::constants::MOTION_Q;
use crate::game::rotation::turn_offset;
use crate::game::sync_profile::SyncProfile;
use crate::proto::game::v1::{
    ClaimControl, ClientEnvelope, MergeGroups, MergeResult, PuzzleSetup, RotateHeld, StreamFrame,
    TransportKind, client_envelope, server_envelope, stream_frame,
};

// 3 x 2 grid of 200 x 160 px cells.
const CELL_W_Q: i32 = 200 * MOTION_Q;
const CELL_H_Q: i32 = 160 * MOTION_Q;

fn room(rotation_enabled: bool) -> RoomState {
    room_extra(rotation_enabled, true)
}

fn room_extra(rotation_enabled: bool, extra_pose_ticks: bool) -> RoomState {
    let setup = PuzzleSetup {
        image_url: "https://example.test/p.png".into(),
        image_width: 600,
        image_height: 320,
        piece_count: 6,
        seed: 3,
        rotation_enabled,
    };
    let mut st = RoomState::new(
        "g".into(),
        setup,
        3,
        2,
        100,
        SyncProfile::Repaired,
        extra_pose_ticks,
        0,
        "p1".into(),
    );
    for p in &mut st.board.pieces {
        p.rotation = 0;
    }
    st
}

fn attach(st: &mut RoomState, player_id: &str) -> mpsc::UnboundedReceiver<StreamFrame> {
    let (input_tx, input_rx) = mpsc::unbounded_channel();
    let (world_tx, _) = mpsc::unbounded_channel();
    let (reply, _) = oneshot::channel();
    handle_command(
        st,
        RoomCommand::Attach {
            player_id: player_id.into(),
            display_name: player_id.into(),
            out: PlayerOut {
                conn_id: 0,
                input_tx,
                world_tx,
                motion_tx: None,
                dual_bidi: true,
                transport: TransportKind::Websocket,
            },
            reply,
        },
    );
    input_rx
}

fn send(st: &mut RoomState, player_id: &str, body: client_envelope::Body) {
    let motion = matches!(
        body,
        client_envelope::Body::Cursor(_) | client_envelope::Body::MoveHeld(_)
    );
    let seq = if motion {
        st.players[player_id].last_motion_seq + 1
    } else {
        st.players[player_id].last_seq + 1
    };
    apply_client_input(
        st,
        player_id,
        ClientEnvelope {
            seq,
            body: Some(body),
            ..Default::default()
        },
    );
}

fn claim(st: &mut RoomState, player_id: &str, anchor: u32) {
    let body = client_envelope::Body::Claim(ClaimControl {
        piece_indices: vec![anchor],
        anchor_piece_index: anchor,
        client_claim_id: 1,
    });
    send(st, player_id, body);
}

fn rotate(st: &mut RoomState, player_id: &str, anchor: u32, group_id: u32, turns: u32) {
    let body = client_envelope::Body::Rotate(RotateHeld {
        anchor_piece_index: anchor,
        group_id,
        quarter_turns: turns,
    });
    send(st, player_id, body);
}

fn merge(
    st: &mut RoomState,
    rx: &mut mpsc::UnboundedReceiver<StreamFrame>,
    moving: u32,
    target: u32,
    anchor_q: (i32, i32),
) -> MergeResult {
    let request = MergeGroups {
        moving_group_id: moving,
        target_group_id: target,
        moving_anchor_x_q: anchor_q.0,
        moving_anchor_y_q: anchor_q.1,
        client_merge_id: 7,
        ..Default::default()
    };
    send_merge(st, rx, request)
}

fn send_merge(
    st: &mut RoomState,
    rx: &mut mpsc::UnboundedReceiver<StreamFrame>,
    request: MergeGroups,
) -> MergeResult {
    send(st, "a", client_envelope::Body::Merge(request));
    let mut found = None;
    while let Ok(frame) = rx.try_recv() {
        if let Some(stream_frame::Body::Server(env)) = frame.body
            && let Some(server_envelope::Body::MergeResult(result)) = env.body
        {
            found = Some(result);
        }
    }
    found.expect("merge result")
}

fn place(st: &mut RoomState, index: u32, pos: (i32, i32), rotation: u32, group_id: u32) {
    let p = st.piece_mut(index).unwrap();
    (p.x_q, p.y_q) = pos;
    p.rotation = rotation;
    p.group_id = group_id;
}

fn pos(st: &RoomState, index: u32) -> (i32, i32) {
    let p = st.piece(index).unwrap();
    (p.x_q, p.y_q)
}

/// Where piece `index` sits when joined to piece 0 at `origin`, turned `rotation`.
fn joined(origin: (i32, i32), index: u32, rotation: u32) -> (i32, i32) {
    let col = (index % 3) as i32;
    let row = (index / 3) as i32;
    let (ox, oy) = turn_offset(col * CELL_W_Q, row * CELL_H_Q, rotation);
    (origin.0 + ox, origin.1 + oy)
}

fn attach_world(st: &mut RoomState, player_id: &str) -> mpsc::UnboundedReceiver<StreamFrame> {
    let (input_tx, _) = mpsc::unbounded_channel();
    let (world_tx, world_rx) = mpsc::unbounded_channel();
    let (reply, _) = oneshot::channel();
    handle_command(
        st,
        RoomCommand::Attach {
            player_id: player_id.into(),
            display_name: player_id.into(),
            out: PlayerOut {
                conn_id: 0,
                input_tx,
                world_tx,
                motion_tx: None,
                dual_bidi: true,
                transport: TransportKind::Websocket,
            },
            reply,
        },
    );
    world_rx
}

fn world_ticks(rx: &mut mpsc::UnboundedReceiver<StreamFrame>) -> Vec<crate::proto::game::v1::Tick> {
    let mut ticks = Vec::new();
    while let Ok(frame) = rx.try_recv() {
        if let Some(stream_frame::Body::Server(env)) = frame.body
            && let Some(server_envelope::Body::Tick(tick)) = env.body
        {
            ticks.push(tick);
        }
    }
    ticks
}

#[test]
fn visual_scenario_waits_for_a_pointer_then_places_the_bot() {
    use super::tick::tick_once;
    use crate::game::scenario::{SCENARIO_BOT_ID, ScenarioDriver, board_geom};
    use crate::proto::game::v1::{CursorUpdate, MotionSample};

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
    use crate::game::scenario::{SCENARIO_BOT_ID, ScenarioDriver, board_geom};
    use crate::proto::game::v1::{CursorUpdate, MotionSample, VisualScenario};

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

    use crate::proto::game::v1::{CursorUpdate, MotionSample};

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
    use crate::proto::game::v1::{CursorUpdate, MotionSample};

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
