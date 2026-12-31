use std::collections::HashSet;
use std::time::Instant;

use tracing::warn;

use super::fanout::{
    broadcast_input, broadcast_world, build_presence_frame, deliver_pose_tick, deliver_tick,
};
use super::pose::{advance_room_motion, broadcast_pose_snapshot, collect_online_player_poses};
use super::{RoomState, now_ms};
use crate::game::constants::{
    HEARTBEAT_TIMEOUT, POSE_SNAPSHOT_EVERY_TICKS, RELAY_POSE_PUSH_MIN, RESYNC_EVERY_TICKS,
};
use crate::game::sync_profile::SyncProfile;
use crate::proto::game::v1::{GameEvent, Tick, game_event, server_envelope};

pub(super) fn force_release_player(st: &mut RoomState, player_id: &str, reason: &str) {
    let groups: Vec<u32> = st
        .holdings
        .iter()
        .filter(|(_, h)| h.player_id == player_id)
        .map(|(g, _)| *g)
        .collect();
    if groups.is_empty() {
        return;
    }

    let mut released = Vec::new();
    // Freeze held pieces at last smoothed pose when available.
    let held_sample = st.players.get(player_id).map(|p| p.held.clone());

    for g in groups {
        if let Some(h) = st.holdings.remove(&g) {
            released.extend(h.members.iter().copied());
            // A locked edge stays where it was seated. The last drag sample
            // belongs to the piece that just joined, and applying that delta
            // would slide the whole fixed group.
            if crate::game::fix_edge::group_is_fixed(&st.board, g) {
                continue;
            }
            if let Some(traj) = &held_sample
                && traj.has_sample
            {
                let sample = traj.to_sample();
                // Apply anchor delta to members relative to stored board anchor.
                if let Some(anchor) = st.piece(h.anchor_piece_index).cloned() {
                    let ox = sample.x_q - anchor.x_q;
                    let oy = sample.y_q - anchor.y_q;
                    for idx in &h.members {
                        if let Some(p) = st.piece_mut(*idx) {
                            p.x_q += ox;
                            p.y_q += oy;
                            p.rev = p.rev.wrapping_add(1);
                        }
                    }
                }
            }
        }
    }
    if !released.is_empty() {
        st.bump_board_rev();
        let event = st.server_envelope(server_envelope::Body::GameEvent(GameEvent {
            kind: game_event::Kind::ForceRelease as i32,
            message: reason.into(),
            released_piece_indices: released,
            board: Some(st.board.clone()),
        }));
        broadcast_input(st, event);
        super::fix_edge_tally::after_board_change(st);
        super::board_gap::note_board_gap(st, "force_release", Some(player_id));
        super::release_hold_vote::tick_vote(st);
    }
}

pub(super) fn tick_once(st: &mut RoomState) {
    let now = Instant::now();
    let timed_out: Vec<String> = st
        .players
        .iter()
        .filter(|(_, p)| p.out.is_some() && now.duration_since(p.last_seen) > HEARTBEAT_TIMEOUT)
        .map(|(id, _)| id.clone())
        .collect();

    for pid in &timed_out {
        warn!(player_id = %pid, game_id = %st.game_id, "heartbeat timeout");
        force_release_player(st, pid, "heartbeat timeout");
        if let Some(p) = st.players.get_mut(pid) {
            p.online = false;
            p.out = None;
        }
    }
    if !timed_out.is_empty() {
        let presence = build_presence_frame(st, timed_out.clone());
        broadcast_world(st, presence);
    }

    let observer_timed_out: Vec<String> = st
        .observers
        .iter()
        .filter(|(_, o)| o.out.is_some() && now.duration_since(o.last_seen) > HEARTBEAT_TIMEOUT)
        .map(|(id, _)| id.clone())
        .collect();
    for oid in observer_timed_out {
        if let Some(observer) = st.observers.get_mut(&oid) {
            observer.out = None;
        }
        st.observers.remove(&oid);
    }

    super::untangle_anim::sample(st);

    if !st.any_socket_open() {
        if st.empty_since.is_none() {
            st.empty_since = Some(Instant::now());
        }
        return;
    }

    super::untangle_vote::tick_vote(st);
    super::release_hold_vote::tick_vote(st);
    super::fix_edge_vote::tick_vote(st);

    st.tick_id = st.tick_id.wrapping_add(1);
    let server_now = now_ms() as f64;
    let force_resync = st.tick_id.is_multiple_of(RESYNC_EVERY_TICKS);

    if st.sync_profile == SyncProfile::Repaired {
        advance_room_motion(st, server_now);
    }
    st.drive_scenario(Instant::now());
    if st.world_silent() {
        return;
    }
    let players_pose = collect_online_player_poses(st, server_now);

    // Per-recipient ticks (resync flag may differ). Observers get the same
    // board and player poses; they are not listed in Tick.players.
    let player_ids = st.recipient_ids();
    for pid in player_ids {
        let resync = force_resync
            || st
                .players
                .get(&pid)
                .map(|p| p.wants_resync)
                .or_else(|| st.observers.get(&pid).map(|o| o.wants_resync))
                .unwrap_or(false);
        if let Some(p) = st.players.get_mut(&pid) {
            if resync {
                p.sync.forget_content_fingerprints();
            }
            p.wants_resync = false;
        } else if let Some(observer) = st.observers.get_mut(&pid) {
            if resync {
                observer.sync.forget_content_fingerprints();
            }
            observer.wants_resync = false;
        }
        let piece_deltas = if resync {
            st.board.pieces.clone()
        } else {
            // Delta: pieces whose rev changed recently — for v1 send all resting
            // pieces that are not currently held (cheap enough under 200 pieces).
            let held_pieces: HashSet<u32> = st
                .holdings
                .values()
                .flat_map(|h| h.members.iter().copied())
                .collect();
            st.board
                .pieces
                .iter()
                .filter(|p| !held_pieces.contains(&p.piece_index))
                .cloned()
                .collect()
        };

        let tick = Tick {
            tick_id: st.tick_id,
            board_rev: st.board.board_rev,
            players: players_pose.clone(),
            piece_deltas,
            holdings: st.holdings_proto(),
            resync,
            untangle_anim_remaining_ms: super::untangle_anim::remaining_ms(st),
            won: st.won,
            edge_fixed: st.board.edge_fixed,
            edge_group_id: st.board.edge_group_id,
        };
        deliver_tick(st, &pid, tick);
    }

    if st.tick_id.is_multiple_of(POSE_SNAPSHOT_EVERY_TICKS) && !st.poses_suppressed() {
        broadcast_pose_snapshot(st);
    }
    super::board_gap::note_board_gap(st, "tick", None);
}

/// Pose-only tick after a cursor or held sample. Both profiles. The board
/// tick stays on its own timer. Off while poses are suppressed, while a
/// scenario is applying cursor and held together, and while network glitch
/// has disabled extra pushes.
pub(super) fn maybe_push_pose_tick(st: &mut RoomState) {
    if st.world_silent()
        || st.pose_push_deferred
        || st.poses_suppressed()
        || !st.relay_extra_pose_ticks
    {
        return;
    }
    let now = Instant::now();
    if let Some(last) = st.relay_last_pose_push
        && now.duration_since(last) < RELAY_POSE_PUSH_MIN
    {
        return;
    }
    st.relay_last_pose_push = Some(now);
    broadcast_pose_tick(st);
}

/// Pose-only tick so observers see cursor/held motion between board ticks.
pub(super) fn broadcast_pose_tick(st: &mut RoomState) {
    if st.world_silent() || st.poses_suppressed() || !st.any_socket_open() {
        return;
    }
    st.tick_id = st.tick_id.wrapping_add(1);
    let server_now = now_ms() as f64;
    let players_pose = collect_online_player_poses(st, server_now);
    let player_ids = st.recipient_ids();
    for pid in player_ids {
        let tick = Tick {
            tick_id: st.tick_id,
            board_rev: st.board.board_rev,
            players: players_pose.clone(),
            piece_deltas: Vec::new(),
            holdings: st.holdings_proto(),
            resync: false,
            untangle_anim_remaining_ms: super::untangle_anim::remaining_ms(st),
            won: st.won,
            edge_fixed: st.board.edge_fixed,
            edge_group_id: st.board.edge_group_id,
        };
        deliver_pose_tick(st, &pid, tick);
    }
}
