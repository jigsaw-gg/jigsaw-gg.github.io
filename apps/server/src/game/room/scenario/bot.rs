//! Fake-remote envelopes for the visual scenarios.

use std::time::Instant;

use super::super::fanout::{broadcast_world, build_presence_frame};
use super::super::input::apply_client_input;
use super::super::tick::force_release_player;
use super::super::{PlayerRuntime, RoomState};
use crate::game::constants::MOTION_Q;
use crate::game::pose_delta::RecipientSync;
use crate::game::scenario::{
    GrabScript, SCENARIO_BOT_ID, SCENARIO_BOT_NAME, ScenarioSample, StormLink,
};
use crate::proto::game::v1::{
    ClaimControl, ClientEnvelope, CursorUpdate, MotionSample, MoveHeld, PieceState, ReleaseControl,
    client_envelope,
};

impl RoomState {
    /// Drop / attach / leave for the reconnect-storm scenario. Returns true
    /// when this tick should not ingest bot input.
    pub(super) fn apply_storm_link(&mut self, link: StormLink) -> bool {
        match link {
            StormLink::Stay => false,
            StormLink::Attach => {
                if let Some(player) = self.players.get_mut(SCENARIO_BOT_ID) {
                    player.online = true;
                    player.last_seen = Instant::now();
                }
                let presence = build_presence_frame(self, Vec::new());
                broadcast_world(self, presence);
                false
            }
            StormLink::Drop | StormLink::Leave => {
                force_release_player(self, SCENARIO_BOT_ID, "disconnect");
                if let Some(player) = self.players.get_mut(SCENARIO_BOT_ID) {
                    player.online = false;
                    player.out = None;
                }
                let presence = build_presence_frame(self, Vec::new());
                broadcast_world(self, presence);
                true
            }
        }
    }

    pub(super) fn ensure_scenario_bot(&mut self) -> bool {
        if self.players.contains_key(SCENARIO_BOT_ID) {
            return false;
        }
        self.players.insert(
            SCENARIO_BOT_ID.to_string(),
            PlayerRuntime {
                display_name: SCENARIO_BOT_NAME.to_string(),
                online: true,
                connections: 0,
                bot: true,
                last_seen: Instant::now(),
                last_seq: 0,
                last_motion_seq: 0,
                cursor: crate::game::motion::Trajectory::default(),
                held: crate::game::motion::Trajectory::default(),
                relay_cursor: None,
                relay_held: None,
                out: None,
                conn_id: 0,
                wants_resync: false,
                sync: RecipientSync::default(),
            },
        );
        true
    }

    /// Same cursor envelope a remote player sends. The active sync profile
    /// ingests it; this path does not branch on the profile.
    pub(super) fn send_bot_cursor(&mut self, sample: ScenarioSample) {
        let seq = {
            let Some(player) = self.players.get(SCENARIO_BOT_ID) else {
                return;
            };
            if !player.bot {
                return;
            }
            player.last_motion_seq.saturating_add(1).max(1)
        };
        let clock = sample.client_time_ms;
        let envelope = ClientEnvelope {
            game_id: self.game_id.clone(),
            player_id: SCENARIO_BOT_ID.to_string(),
            seq,
            client_time_ms: clock as i64,
            body: Some(client_envelope::Body::Cursor(CursorUpdate {
                motion: Some(cursor_sample(sample)),
            })),
        };
        apply_client_input(self, SCENARIO_BOT_ID, envelope);
    }

    pub(super) fn send_bot_grab(&mut self, grab: GrabScript) {
        let Some(piece) = self.piece(grab.piece_index).cloned() else {
            return;
        };
        if grab.claim {
            self.apply_bot(
                false,
                client_envelope::Body::Claim(ClaimControl {
                    piece_indices: vec![grab.piece_index],
                    anchor_piece_index: grab.piece_index,
                    client_claim_id: 1,
                }),
            );
        }
        if grab.release {
            let held = grab.held;
            self.apply_bot(
                false,
                client_envelope::Body::Release(ReleaseControl {
                    piece_indices: vec![grab.piece_index],
                    final_poses: vec![PieceState {
                        piece_index: grab.piece_index,
                        x_q: quantize_px(held.map(|h| h.x).unwrap_or(0.0)),
                        y_q: quantize_px(held.map(|h| h.y).unwrap_or(0.0)),
                        group_id: piece.group_id,
                        rev: piece.rev,
                        rotation: piece.rotation,
                        last_commit_player_id: String::new(),
                        connected_by_player_id: String::new(),
                    }],
                }),
            );
            return;
        }
        let Some(held) = grab.held else {
            return;
        };
        self.apply_bot(
            true,
            client_envelope::Body::MoveHeld(MoveHeld {
                anchor_piece_index: grab.piece_index,
                group_id: piece.group_id,
                member_piece_indices: vec![grab.piece_index],
                motion: Some(MotionSample {
                    hide: false,
                    anchor: false,
                    absolute: true,
                    x_q: quantize_px(held.x),
                    y_q: quantize_px(held.y),
                    dt_ms: 0,
                    vx_q: quantize_px(held.vx),
                    vy_q: quantize_px(held.vy),
                    ax_q: 0,
                    ay_q: 0,
                    client_time_ms: held.client_time_ms,
                }),
            }),
        );
    }

    pub(super) fn send_bot_stale_held(&mut self, sample: ScenarioSample) {
        let Some(piece) = self
            .board
            .pieces
            .iter()
            .min_by_key(|piece| piece.piece_index)
            .cloned()
        else {
            return;
        };
        self.apply_bot(
            true,
            client_envelope::Body::MoveHeld(MoveHeld {
                anchor_piece_index: piece.piece_index,
                group_id: piece.group_id,
                member_piece_indices: vec![piece.piece_index],
                motion: Some(MotionSample {
                    hide: false,
                    anchor: false,
                    absolute: true,
                    x_q: quantize_px(sample.x),
                    y_q: quantize_px(sample.y),
                    dt_ms: 0,
                    vx_q: 0,
                    vy_q: 0,
                    ax_q: 0,
                    ay_q: 0,
                    client_time_ms: sample.client_time_ms,
                }),
            }),
        );
    }

    fn apply_bot(&mut self, motion: bool, body: client_envelope::Body) {
        let Some(seq) = self.bot_seq(motion) else {
            return;
        };
        let envelope = ClientEnvelope {
            game_id: self.game_id.clone(),
            player_id: SCENARIO_BOT_ID.to_string(),
            seq,
            client_time_ms: 0,
            body: Some(body),
        };
        apply_client_input(self, SCENARIO_BOT_ID, envelope);
    }

    fn bot_seq(&self, motion: bool) -> Option<u64> {
        let player = self.players.get(SCENARIO_BOT_ID)?;
        if !player.bot {
            return None;
        }
        Some(if motion {
            player.last_motion_seq.saturating_add(1).max(1)
        } else {
            player.last_seq.saturating_add(1).max(1)
        })
    }
}

fn cursor_sample(sample: ScenarioSample) -> MotionSample {
    MotionSample {
        hide: false,
        anchor: false,
        absolute: true,
        x_q: quantize_px(sample.x),
        y_q: quantize_px(sample.y),
        dt_ms: 0,
        vx_q: quantize_px(sample.vx),
        vy_q: quantize_px(sample.vy),
        ax_q: 0,
        ay_q: 0,
        client_time_ms: sample.client_time_ms,
    }
}

fn quantize_px(px: f32) -> i32 {
    (px * MOTION_Q as f32).round() as i32
}
