use bytes::Bytes;
use tokio::sync::mpsc;

use super::{RoomState, now_ms};
use crate::game::framing::encode_datagram;
use crate::proto::game::v1::{
    MotionDatagram, PlayerPose, PoseFanout, PresenceUpdate, ServerEnvelope, StreamFrame,
    StreamKind, Tick, motion_datagram, server_envelope,
};

/// Reliable world tick. WebTransport recipients get board/holdings only;
/// live poses go out as sparse numbered datagrams, plus a keepalive when
/// nothing changed so a later packet can reveal a hole.
pub(super) fn deliver_tick(st: &mut RoomState, player_id: &str, mut tick: Tick) {
    if st.poses_suppressed() {
        tick.players.clear();
        send_world_tick(st, player_id, tick);
        return;
    }
    if let Some(tx) = motion_tx(st, player_id) {
        let poses = std::mem::take(&mut tick.players);
        emit_pose_packets(
            st,
            player_id,
            &tx,
            tick.tick_id,
            tick.board_rev,
            &poses,
            true,
        );
    }
    send_world_tick(st, player_id, tick);
}

/// Pose push between board ticks. WebTransport sends only a datagram, and
/// only when a pose changed (a lost sample must not stall the next one).
/// WebSocket still gets a pose tick on the stream.
pub(super) fn deliver_pose_tick(st: &mut RoomState, player_id: &str, tick: Tick) {
    if st.poses_suppressed() {
        return;
    }
    if let Some(tx) = motion_tx(st, player_id) {
        emit_pose_packets(
            st,
            player_id,
            &tx,
            tick.tick_id,
            tick.board_rev,
            &tick.players,
            false,
        );
        return;
    }
    send_world_tick(st, player_id, tick);
}

fn emit_pose_packets(
    st: &mut RoomState,
    player_id: &str,
    tx: &mpsc::UnboundedSender<Bytes>,
    tick_id: u64,
    board_rev: u64,
    poses: &[PlayerPose],
    allow_empty: bool,
) {
    let Some(sync) = st.recipient_sync_mut(player_id) else {
        return;
    };
    let packets = sync.packets_from(poses, allow_empty);
    for (packet_id, players) in packets {
        send_pose_datagram(tx, tick_id, board_rev, packet_id, players);
    }
}

pub(super) fn motion_tx(st: &RoomState, player_id: &str) -> Option<mpsc::UnboundedSender<Bytes>> {
    st.recipient_out(player_id)
        .and_then(|out| out.motion_tx.clone())
}

pub(super) fn send_world_tick(st: &mut RoomState, player_id: &str, tick: Tick) {
    let env = st.server_envelope(server_envelope::Body::Tick(tick));
    let frame = StreamFrame {
        stream: StreamKind::World as i32,
        seq: env.seq,
        time_ms: env.server_time_ms,
        body: Some(crate::proto::game::v1::stream_frame::Body::Server(env)),
    };
    if let Some(out) = st.recipient_out(player_id) {
        let _ = out.world_tx.send(frame);
    }
}

pub(super) fn send_pose_datagram(
    tx: &mpsc::UnboundedSender<Bytes>,
    tick_id: u64,
    board_rev: u64,
    packet_id: u64,
    players: Vec<PlayerPose>,
) {
    let datagram = MotionDatagram {
        seq: packet_id,
        time_ms: now_ms(),
        body: Some(motion_datagram::Body::Poses(PoseFanout {
            tick_id,
            board_rev,
            players,
            packet_id,
        })),
    };
    let _ = tx.send(encode_datagram(&datagram));
}

pub(super) fn build_presence_frame(st: &mut RoomState, removed: Vec<String>) -> StreamFrame {
    let env = st.server_envelope(server_envelope::Body::Presence(PresenceUpdate {
        players: st.snapshot_players(),
        removed_player_ids: removed,
    }));
    StreamFrame {
        stream: StreamKind::World as i32,
        seq: env.seq,
        time_ms: env.server_time_ms,
        body: Some(crate::proto::game::v1::stream_frame::Body::Server(env)),
    }
}

pub(super) fn broadcast_world(st: &RoomState, frame: StreamFrame) {
    for p in st.players.values() {
        if let Some(out) = &p.out {
            let _ = out.world_tx.send(frame.clone());
        }
    }
    for o in st.observers.values() {
        if let Some(out) = &o.out {
            let _ = out.world_tx.send(frame.clone());
        }
    }
}

pub(super) fn broadcast_input(st: &RoomState, env: ServerEnvelope) {
    let frame = StreamFrame {
        stream: StreamKind::Input as i32,
        seq: env.seq,
        time_ms: env.server_time_ms,
        body: Some(crate::proto::game::v1::stream_frame::Body::Server(env)),
    };
    for p in st.players.values() {
        if let Some(out) = &p.out {
            let _ = out.input_tx.send(frame.clone());
        }
    }
    for o in st.observers.values() {
        if let Some(out) = &o.out {
            let _ = out.input_tx.send(frame.clone());
        }
    }
}

pub(super) fn send_input_to(st: &RoomState, player_id: &str, env: ServerEnvelope) {
    let frame = StreamFrame {
        stream: StreamKind::Input as i32,
        seq: env.seq,
        time_ms: env.server_time_ms,
        body: Some(crate::proto::game::v1::stream_frame::Body::Server(env)),
    };
    if let Some(out) = st.recipient_out(player_id) {
        let _ = out.input_tx.send(frame);
    }
}
