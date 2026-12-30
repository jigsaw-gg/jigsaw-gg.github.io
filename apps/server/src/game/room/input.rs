use std::time::Instant;

use tracing::debug;

use super::claim::handle_claim;
use super::fanout::{broadcast_world, build_presence_frame, send_input_to};
use super::merge::handle_merge;
use super::pose::{reply_missing_updates, send_pose_snapshot_to};
use super::release::{handle_move_held, handle_release, handle_rotate};
use super::tick::maybe_push_pose_tick;
use super::{RoomState, now_ms};
use crate::game::sync_profile::SyncProfile;
use crate::otel;
use crate::proto::game::v1::{ClientEnvelope, HeartbeatAck, client_envelope, server_envelope};

pub(super) fn apply_client_input(st: &mut RoomState, player_id: &str, envelope: ClientEnvelope) {
    let _guard = otel::input_span("client_envelope").entered();
    otel::record_room_actor(&st.game_id, player_id);

    if !st.players.contains_key(player_id) {
        apply_observer_input(st, player_id, envelope);
        return;
    }
    let Some(player) = st.players.get_mut(player_id) else {
        return;
    };
    let motion = matches!(
        envelope.body,
        Some(client_envelope::Body::Cursor(_)) | Some(client_envelope::Body::MoveHeld(_))
    );
    if motion {
        if envelope.seq != 0 && envelope.seq <= player.last_motion_seq {
            debug!(%player_id, seq = envelope.seq, "drop old/dup motion seq");
            return;
        }
        if envelope.seq != 0 {
            player.last_motion_seq = envelope.seq;
        }
    } else {
        if envelope.seq != 0 && envelope.seq <= player.last_seq {
            debug!(%player_id, seq = envelope.seq, "drop old/dup seq");
            return;
        }
        if envelope.seq != 0 {
            player.last_seq = envelope.seq;
        }
    }
    player.last_seen = Instant::now();
    player.online = true;

    let body = match envelope.body {
        Some(b) => b,
        None => return,
    };

    match body {
        client_envelope::Body::Heartbeat(hb) => {
            let ack = st.server_envelope(server_envelope::Body::HeartbeatAck(HeartbeatAck {
                nonce: hb.nonce,
                server_time_ms: now_ms(),
            }));
            send_input_to(st, player_id, ack);
        }
        client_envelope::Body::Cursor(cursor) => {
            if let Some(sample) = cursor.motion {
                if !sample.hide {
                    st.note_human_pointer(player_id);
                }
                let now = now_ms() as f64;
                if let Some(p) = st.players.get_mut(player_id) {
                    if st.sync_profile == SyncProfile::Relay {
                        p.relay_cursor = Some(sample);
                    } else {
                        p.cursor.push_sample(&sample, now);
                    }
                }
                maybe_push_pose_tick(st);
            }
        }
        client_envelope::Body::Claim(claim) => {
            handle_claim(st, player_id, claim);
        }
        client_envelope::Body::Release(release) => {
            handle_release(st, player_id, release);
        }
        client_envelope::Body::MoveHeld(mv) => {
            handle_move_held(st, player_id, mv);
        }
        client_envelope::Body::Merge(merge) => {
            handle_merge(st, player_id, merge);
        }
        client_envelope::Body::Rename(rename) => {
            if let Some(p) = st.players.get_mut(player_id) {
                p.display_name = rename.display_name.clone();
            }
            if !rename.display_name.is_empty() {
                st.known_display_names
                    .insert(player_id.to_string(), rename.display_name);
            }
            let presence = build_presence_frame(st, Vec::new());
            broadcast_world(st, presence);
        }
        client_envelope::Body::Resync(_) => {
            if let Some(p) = st.players.get_mut(player_id) {
                p.wants_resync = true;
            }
            if !st.world_silent() {
                send_pose_snapshot_to(st, player_id);
            }
        }
        client_envelope::Body::Pace(_) => {
            // Backpressure hint — honored by coalescing; nothing else for v1.
        }
        client_envelope::Body::Rotate(rotate) => {
            handle_rotate(st, player_id, rotate);
        }
        client_envelope::Body::MissingUpdates(req) => {
            if !st.world_silent() {
                reply_missing_updates(st, player_id, req);
            }
        }
        client_envelope::Body::RequestUntangle(_) => {
            super::untangle_vote::handle_request(st, player_id);
        }
        client_envelope::Body::CastUntangleVote(vote) => {
            super::untangle_vote::handle_cast(st, player_id, vote);
        }
        client_envelope::Body::VetoUntangle(veto) => {
            super::untangle_vote::handle_veto(st, player_id, veto);
        }
        client_envelope::Body::SetUntangleVoteConfig(req) => {
            super::untangle_vote::handle_set_config(st, player_id, req);
        }
        client_envelope::Body::RequestReleaseHold(req) => {
            super::release_hold_vote::handle_request(st, player_id, req);
        }
        client_envelope::Body::CastReleaseHoldVote(vote) => {
            super::release_hold_vote::handle_cast(st, player_id, vote);
        }
        client_envelope::Body::VetoReleaseHold(veto) => {
            super::release_hold_vote::handle_veto(st, player_id, veto);
        }
        client_envelope::Body::RequestFixEdge(_) => {
            super::fix_edge_vote::handle_request(st, player_id);
        }
        client_envelope::Body::CastFixEdgeVote(vote) => {
            super::fix_edge_vote::handle_cast(st, player_id, vote);
        }
        client_envelope::Body::VetoFixEdge(veto) => {
            super::fix_edge_vote::handle_veto(st, player_id, veto);
        }
        client_envelope::Body::Telemetry(batch) => {
            otel::forward_client_otlp(player_id, &st.game_id, batch.otlp_protobuf);
        }
    }
}

fn apply_observer_input(st: &mut RoomState, observer_id: &str, envelope: ClientEnvelope) {
    let Some(observer) = st.observers.get_mut(observer_id) else {
        return;
    };
    if envelope.seq != 0 && envelope.seq <= observer.last_seq {
        debug!(%observer_id, seq = envelope.seq, "drop old/dup observer seq");
        return;
    }
    if envelope.seq != 0 {
        observer.last_seq = envelope.seq;
    }
    observer.last_seen = Instant::now();

    let Some(body) = envelope.body else {
        return;
    };
    match body {
        client_envelope::Body::Heartbeat(hb) => {
            let ack = st.server_envelope(server_envelope::Body::HeartbeatAck(HeartbeatAck {
                nonce: hb.nonce,
                server_time_ms: now_ms(),
            }));
            send_input_to(st, observer_id, ack);
        }
        client_envelope::Body::Resync(_) => {
            if let Some(observer) = st.observers.get_mut(observer_id) {
                observer.wants_resync = true;
            }
            if !st.world_silent() {
                send_pose_snapshot_to(st, observer_id);
            }
        }
        client_envelope::Body::Pace(_) => {}
        client_envelope::Body::MissingUpdates(req) => {
            if !st.world_silent() {
                reply_missing_updates(st, observer_id, req);
            }
        }
        client_envelope::Body::Telemetry(batch) => {
            otel::forward_client_otlp(observer_id, &st.game_id, batch.otlp_protobuf);
        }
        _ => {}
    }
}
