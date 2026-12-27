use tokio::sync::{mpsc, oneshot};

use super::super::command::handle_command;
use super::super::input::apply_client_input;
use super::super::{PlayerOut, RoomCommand, RoomState};
use crate::game::constants::MOTION_Q;
use crate::game::rotation::turn_offset;
use crate::game::sync_profile::SyncProfile;
use crate::proto::game::v1::{
    ClaimControl, ClientEnvelope, MergeGroups, MergeResult, PieceState, PuzzleSetup,
    ReleaseControl, RotateHeld, StreamFrame, TransportKind, client_envelope, server_envelope,
    stream_frame,
};

// 3 x 2 grid of 200 x 160 px cells.
pub(in crate::game::room) const CELL_W_Q: i32 = 200 * MOTION_Q;
pub(in crate::game::room) const CELL_H_Q: i32 = 160 * MOTION_Q;

pub(in crate::game::room) fn room(rotation_enabled: bool) -> RoomState {
    room_extra(rotation_enabled, true)
}

pub(in crate::game::room) fn room_extra(
    rotation_enabled: bool,
    extra_pose_ticks: bool,
) -> RoomState {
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

pub(in crate::game::room) fn attach(
    st: &mut RoomState,
    player_id: &str,
) -> mpsc::UnboundedReceiver<StreamFrame> {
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

pub(in crate::game::room) fn send(
    st: &mut RoomState,
    player_id: &str,
    body: client_envelope::Body,
) {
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

pub(in crate::game::room) fn claim(st: &mut RoomState, player_id: &str, anchor: u32) {
    let body = client_envelope::Body::Claim(ClaimControl {
        piece_indices: vec![anchor],
        anchor_piece_index: anchor,
        client_claim_id: 1,
    });
    send(st, player_id, body);
}

pub(in crate::game::room) fn release(
    st: &mut RoomState,
    player_id: &str,
    poses: Vec<(u32, i32, i32)>,
) {
    let body = client_envelope::Body::Release(ReleaseControl {
        piece_indices: poses.iter().map(|(index, _, _)| *index).collect(),
        final_poses: poses
            .into_iter()
            .map(|(piece_index, x_q, y_q)| PieceState {
                piece_index,
                x_q,
                y_q,
                ..Default::default()
            })
            .collect(),
    });
    send(st, player_id, body);
}

pub(in crate::game::room) fn rotate(
    st: &mut RoomState,
    player_id: &str,
    anchor: u32,
    group_id: u32,
    turns: u32,
) {
    let body = client_envelope::Body::Rotate(RotateHeld {
        anchor_piece_index: anchor,
        group_id,
        quarter_turns: turns,
    });
    send(st, player_id, body);
}

pub(in crate::game::room) fn merge(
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

pub(in crate::game::room) fn send_merge(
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

pub(in crate::game::room) fn place(
    st: &mut RoomState,
    index: u32,
    pos: (i32, i32),
    rotation: u32,
    group_id: u32,
) {
    let p = st.piece_mut(index).unwrap();
    (p.x_q, p.y_q) = pos;
    p.rotation = rotation;
    p.group_id = group_id;
}

pub(in crate::game::room) fn pos(st: &RoomState, index: u32) -> (i32, i32) {
    let p = st.piece(index).unwrap();
    (p.x_q, p.y_q)
}

/// Where piece `index` sits when joined to piece 0 at `origin`, turned `rotation`.
pub(in crate::game::room) fn joined(origin: (i32, i32), index: u32, rotation: u32) -> (i32, i32) {
    let col = (index % 3) as i32;
    let row = (index / 3) as i32;
    let (ox, oy) = turn_offset(col * CELL_W_Q, row * CELL_H_Q, rotation);
    (origin.0 + ox, origin.1 + oy)
}

pub(in crate::game::room) fn attach_world(
    st: &mut RoomState,
    player_id: &str,
) -> mpsc::UnboundedReceiver<StreamFrame> {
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

pub(in crate::game::room) fn world_ticks(
    rx: &mut mpsc::UnboundedReceiver<StreamFrame>,
) -> Vec<crate::proto::game::v1::Tick> {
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
