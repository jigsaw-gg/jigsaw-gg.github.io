use std::time::Instant;

use super::fanout::{broadcast_world, build_presence_frame};
use super::input::apply_client_input;
use super::tick::force_release_player;
use super::{AttachResult, PlayerRuntime, RoomCommand, RoomState};
use crate::game::constants::{HEARTBEAT_TIMEOUT_MS, RELAY_TICK_HZ, TICK_HZ};
use crate::game::motion::Trajectory;
use crate::game::pose_delta::RecipientSync;
use crate::game::sync_profile::SyncProfile;
use crate::proto::game::v1::{StreamFrame, StreamKind, Welcome, server_envelope};

fn known_display_name(st: &RoomState, player_id: &str, display_name: String) -> String {
    if !display_name.is_empty() {
        return display_name;
    }
    if let Some(existing) = st.players.get(player_id)
        && !existing.display_name.is_empty()
    {
        return existing.display_name.clone();
    }
    if let Some(known) = st.known_display_names.get(player_id)
        && !known.is_empty()
    {
        return known.clone();
    }
    if player_id == st.creator_player_id {
        return st.creator_display_name.clone();
    }
    String::new()
}

fn remember_display_name(st: &mut RoomState, player_id: &str, display_name: &str) {
    if !display_name.is_empty() {
        st.known_display_names
            .insert(player_id.to_string(), display_name.to_string());
    }
}

pub(super) fn handle_command(st: &mut RoomState, cmd: RoomCommand) {
    match cmd {
        RoomCommand::Register {
            player_id,
            display_name,
            reply,
        } => {
            st.empty_since = None;
            let display_name = known_display_name(st, &player_id, display_name);
            remember_display_name(st, &player_id, &display_name);
            let entry = st
                .players
                .entry(player_id.clone())
                .or_insert_with(|| PlayerRuntime {
                    display_name: display_name.clone(),
                    online: false,
                    connections: 0,
                    bot: false,
                    last_seen: Instant::now(),
                    last_seq: 0,
                    last_motion_seq: 0,
                    cursor: Trajectory::default(),
                    held: Trajectory::default(),
                    relay_cursor: None,
                    relay_held: None,
                    out: None,
                    conn_id: 0,
                    wants_resync: true,
                    sync: RecipientSync::default(),
                });
            if !display_name.is_empty() {
                entry.display_name = display_name;
            }
            // Reconnecting same player_id replaces presence; holdings kept until timeout/leave.
            let presence = build_presence_frame(st, Vec::new());
            broadcast_world(st, presence);
            let _ = reply.send(());
        }
        RoomCommand::Attach {
            player_id,
            display_name,
            out,
            reply,
        } => {
            st.empty_since = None;
            let dual = out.dual_bidi;
            let transport = out.transport;
            let conn_id = out.conn_id;
            let display_name = known_display_name(st, &player_id, display_name);
            remember_display_name(st, &player_id, &display_name);
            let entry = st
                .players
                .entry(player_id.clone())
                .or_insert_with(|| PlayerRuntime {
                    display_name: display_name.clone(),
                    online: true,
                    connections: 0,
                    bot: false,
                    last_seen: Instant::now(),
                    last_seq: 0,
                    last_motion_seq: 0,
                    cursor: Trajectory::default(),
                    held: Trajectory::default(),
                    relay_cursor: None,
                    relay_held: None,
                    out: None,
                    conn_id: 0,
                    wants_resync: true,
                    sync: RecipientSync::default(),
                });
            if !display_name.is_empty() {
                entry.display_name = display_name;
            }
            entry.online = true;
            entry.last_seen = Instant::now();
            entry.conn_id = conn_id;
            entry.out = Some(out);
            entry.wants_resync = true;
            entry.sync = RecipientSync::default();
            st.observers.remove(&player_id);

            let welcome_body = st.server_envelope(server_envelope::Body::Welcome(Welcome {
                player_id: player_id.clone(),
                board: Some(st.welcome_board()),
                players: st.snapshot_players(),
                holdings: st.holdings_proto(),
                tick_hz: if st.sync_profile == SyncProfile::Relay {
                    RELAY_TICK_HZ
                } else {
                    TICK_HZ
                },
                heartbeat_timeout_ms: HEARTBEAT_TIMEOUT_MS,
                dual_bidi_streams: dual,
                transport: transport as i32,
                presentation_delay_ms: if st.sync_profile == SyncProfile::Relay {
                    0
                } else {
                    st.presentation_delay_ms
                },
                sync_profile: st.sync_profile.to_proto() as i32,
                creator_player_id: st.creator_player_id.clone(),
                untangle_vote_config: Some(st.untangle_config),
                untangle_vote: Some(super::untangle_vote::vote_update(st)),
                won: st.won,
                release_hold_vote: Some(super::release_hold_tally::vote_update(st)),
            }));
            let welcome = StreamFrame {
                stream: StreamKind::World as i32,
                seq: welcome_body.seq,
                time_ms: welcome_body.server_time_ms,
                body: Some(crate::proto::game::v1::stream_frame::Body::Server(
                    welcome_body,
                )),
            };

            let presence = build_presence_frame(st, Vec::new());
            broadcast_world(st, presence);
            super::board_gap::note_board_gap(st, "attach", Some(&player_id));

            let _ = reply.send(AttachResult {
                welcome,
                board: st.board.clone(),
                players: st.snapshot_players(),
            });
        }
        RoomCommand::AttachObserver {
            observer_id,
            out,
            reply,
        } => {
            st.empty_since = None;
            let dual = out.dual_bidi;
            let transport = out.transport;
            let conn_id = out.conn_id;
            st.observers.insert(
                observer_id.clone(),
                super::ObserverRuntime {
                    last_seen: Instant::now(),
                    last_seq: 0,
                    out: Some(out),
                    conn_id,
                    wants_resync: true,
                    sync: RecipientSync::default(),
                },
            );

            let welcome_body = st.server_envelope(server_envelope::Body::Welcome(Welcome {
                player_id: observer_id.clone(),
                board: Some(st.welcome_board()),
                players: st.snapshot_players(),
                holdings: st.holdings_proto(),
                tick_hz: if st.sync_profile == SyncProfile::Relay {
                    RELAY_TICK_HZ
                } else {
                    TICK_HZ
                },
                heartbeat_timeout_ms: HEARTBEAT_TIMEOUT_MS,
                dual_bidi_streams: dual,
                transport: transport as i32,
                presentation_delay_ms: if st.sync_profile == SyncProfile::Relay {
                    0
                } else {
                    st.presentation_delay_ms
                },
                sync_profile: st.sync_profile.to_proto() as i32,
                creator_player_id: st.creator_player_id.clone(),
                untangle_vote_config: Some(st.untangle_config),
                untangle_vote: Some(super::untangle_vote::vote_update(st)),
                won: st.won,
                release_hold_vote: Some(super::release_hold_tally::vote_update(st)),
            }));
            let welcome = StreamFrame {
                stream: StreamKind::World as i32,
                seq: welcome_body.seq,
                time_ms: welcome_body.server_time_ms,
                body: Some(crate::proto::game::v1::stream_frame::Body::Server(
                    welcome_body,
                )),
            };

            let _ = reply.send(AttachResult {
                welcome,
                board: st.board.clone(),
                players: st.snapshot_players(),
            });
        }
        RoomCommand::Detach {
            player_id,
            explicit_leave,
            conn_id,
        } => {
            if st.observers.contains_key(&player_id) && !st.players.contains_key(&player_id) {
                let stale = !explicit_leave
                    && st
                        .observers
                        .get(&player_id)
                        .is_some_and(|o| o.conn_id != conn_id);
                if !stale {
                    st.observers.remove(&player_id);
                    if !st.any_socket_open() {
                        st.empty_since = Some(Instant::now());
                    }
                }
                return;
            }
            let stale = !explicit_leave
                && st
                    .players
                    .get(&player_id)
                    .is_some_and(|p| p.conn_id != conn_id);
            if !stale {
                force_release_player(st, &player_id, "disconnect");
                if let Some(p) = st.players.get_mut(&player_id) {
                    p.out = None;
                    p.online = false;
                    if explicit_leave {
                        // Keep roster entry briefly offline; presence notifies removal.
                    }
                }
                let removed = if explicit_leave {
                    st.players.remove(&player_id);
                    vec![player_id.clone()]
                } else {
                    Vec::new()
                };
                let presence = build_presence_frame(st, removed);
                broadcast_world(st, presence);
                if !st.any_socket_open() {
                    st.empty_since = Some(Instant::now());
                }
            }
        }
        RoomCommand::ClientInput {
            player_id,
            envelope,
        } => {
            apply_client_input(st, &player_id, envelope);
        }
    }
}
