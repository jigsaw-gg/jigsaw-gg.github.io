use super::{RoomState, now_ms};
use crate::game::sync_profile::SyncProfile;
use crate::proto::game::v1::{
    GetMissingUpdates, MissingUpdates, MotionSample, PlayerPose, PoseSnapshot, StreamFrame,
    StreamKind, server_envelope,
};

pub(super) fn advance_room_motion(st: &mut RoomState, server_now: f64) {
    for p in st.players.values_mut() {
        p.cursor.advance_to(server_now);
        p.held.advance_to(server_now);
    }
}

pub(super) fn collect_online_player_poses(st: &RoomState, server_now_ms: f64) -> Vec<PlayerPose> {
    let hide = MotionSample {
        hide: true,
        ..Default::default()
    };
    st.players
        .iter()
        .filter(|(_, p)| super::scenario::player_visible(p))
        .map(|(id, p)| {
            let hold = st.holdings.values().find(|h| h.player_id == *id);
            let (cursor, cursor_motion_stale) = if st.sync_profile == SyncProfile::Relay {
                (p.relay_cursor.unwrap_or(hide), false)
            } else {
                p.cursor.broadcast_sample(server_now_ms)
            };
            let (held, held_motion_stale) = if hold.is_some() {
                if st.sync_profile == SyncProfile::Relay {
                    (p.relay_held.unwrap_or(hide), false)
                } else if p.held.has_sample {
                    p.held.broadcast_sample(server_now_ms)
                } else {
                    (hide, false)
                }
            } else {
                (hide, false)
            };
            PlayerPose {
                player_id: id.clone(),
                cursor: Some(cursor),
                held: Some(held),
                held_anchor_piece_index: hold.map(|h| h.anchor_piece_index).unwrap_or(0),
                held_group_id: hold.map(|h| h.group_id).unwrap_or(0),
                held_member_indices: hold.map(|h| h.members.clone()).unwrap_or_default(),
                cursor_motion_stale,
                held_motion_stale,
            }
        })
        .collect()
}

pub(super) fn pose_snapshot_payload(st: &mut RoomState) -> PoseSnapshot {
    let server_now = now_ms() as f64;
    if st.sync_profile == SyncProfile::Repaired {
        advance_room_motion(st, server_now);
    }
    let players = collect_online_player_poses(st, server_now);
    PoseSnapshot {
        tick_id: st.tick_id,
        board_rev: st.board.board_rev,
        players,
        server_time_ms: now_ms(),
        pieces: st.board.pieces.clone(),
        holdings: st.holdings_proto(),
    }
}

pub(super) fn send_pose_snapshot_to(st: &mut RoomState, player_id: &str) {
    let snap = pose_snapshot_payload(st);
    let env = st.server_envelope(server_envelope::Body::PoseSnapshot(snap));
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

pub(super) fn broadcast_pose_snapshot(st: &mut RoomState) {
    let snap = pose_snapshot_payload(st);
    let player_ids = st.recipient_ids();
    for pid in player_ids {
        let env = st.server_envelope(server_envelope::Body::PoseSnapshot(snap.clone()));
        let frame = StreamFrame {
            stream: StreamKind::World as i32,
            seq: env.seq,
            time_ms: env.server_time_ms,
            body: Some(crate::proto::game::v1::stream_frame::Body::Server(env)),
        };
        if let Some(out) = st.recipient_out(&pid) {
            let _ = out.world_tx.send(frame);
        }
    }
}

const MAX_MISSING_PACKETS: usize = 256;

/// Reply on the reliable world stream. Does not advance the sim clock.
pub(super) fn reply_missing_updates(st: &mut RoomState, player_id: &str, req: GetMissingUpdates) {
    let Ok(body) = missing_pose_reply(st, player_id, req) else {
        return;
    };
    let env = st.server_envelope(server_envelope::Body::MissingUpdates(body));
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

/// Current poses for players still stale. Does not advance the sim clock.
fn missing_pose_reply(
    st: &RoomState,
    player_id: &str,
    req: GetMissingUpdates,
) -> Result<MissingUpdates, String> {
    if req.missing_packets.len() > MAX_MISSING_PACKETS {
        return Err("too many missing packets".into());
    }
    let (stale, head) = {
        if let Some(player) = st.players.get(player_id) {
            if player.out.is_none() {
                return Err("player not attached".into());
            }
            (
                player.sync.stale_player_ids(
                    req.earliest_uninterrupted_packet,
                    req.latest_received_packet,
                    &req.missing_packets,
                ),
                player.sync.last_sent(),
            )
        } else if let Some(observer) = st.observers.get(player_id) {
            if observer.out.is_none() {
                return Err("observer not attached".into());
            }
            (
                observer.sync.stale_player_ids(
                    req.earliest_uninterrupted_packet,
                    req.latest_received_packet,
                    &req.missing_packets,
                ),
                observer.sync.last_sent(),
            )
        } else {
            return Err("player not in room".into());
        }
    };
    let players = collect_online_player_poses(st, now_ms() as f64)
        .into_iter()
        .filter(|pose| stale.iter().any(|id| id == &pose.player_id))
        .collect();
    Ok(MissingUpdates {
        missing_update_id: req.missing_update_id,
        head_packet_id: head,
        players,
    })
}
