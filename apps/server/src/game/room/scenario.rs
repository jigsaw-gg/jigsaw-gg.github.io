//! Scripted remote pointer. Armed by the first human move, then a 3s wait.

use std::time::{Duration, Instant};

use tracing::{debug, info};

use super::fanout::{broadcast_world, build_presence_frame};
use super::input::apply_client_input;
use super::tick::maybe_push_pose_tick;
use super::{PlayerRuntime, RoomState};
use crate::game::constants::MOTION_Q;
use crate::game::pose_delta::RecipientSync;
use crate::game::scenario::{self, GrabScript, SCENARIO_BOT_ID, SCENARIO_BOT_NAME, ScenarioSample};
use crate::proto::game::v1::{
    ClaimControl, ClientEnvelope, CursorUpdate, MotionSample, MoveHeld, PieceState, ReleaseControl,
    client_envelope,
};

/// Shorter than both world tick intervals (50 ms relay, 100 ms repaired) so the
/// next timer tick still sends the pose, and long enough that an extra pose
/// push in this gap stays dropped. The scenario does not ask which profile is on.
const POSE_DROP_HOLD: Duration = Duration::from_millis(40);

pub(in crate::game::room) fn player_visible(player: &PlayerRuntime) -> bool {
    player.online && (player.out.is_some() || player.bot)
}

impl RoomState {
    pub(in crate::game::room) fn poses_suppressed(&self) -> bool {
        self.scenario_drop_until
            .is_some_and(|until| Instant::now() < until)
    }

    /// First non-hidden pointer sample from an attached human.
    pub(in crate::game::room) fn note_human_pointer(&mut self, player_id: &str) {
        if player_id == SCENARIO_BOT_ID {
            return;
        }
        let attached = self
            .players
            .get(player_id)
            .is_some_and(|player| !player.bot && player.out.is_some());
        if !attached {
            return;
        }
        if let Some(driver) = self.scenario.as_mut() {
            driver.arm(Instant::now());
        }
    }

    /// Steps the scripted pointer. A dropped final-rest pose sets
    /// `scenario_drop_until`, which fanout checks before sending poses.
    pub(in crate::game::room) fn drive_scenario(&mut self, now: Instant) {
        let due = self
            .scenario
            .as_ref()
            .is_some_and(|driver| driver.begin_due(now));
        if due {
            let geom = scenario::board_geom(&self.board.pieces, self.cell_w, self.cell_h);
            let code = self.scenario.as_ref().map(|driver| driver.code());
            if let Some(driver) = self.scenario.as_mut() {
                driver.begin(now, geom);
            }
            let spawned = self.ensure_scenario_bot();
            info!(
                game_id = %self.game_id,
                scenario = code.unwrap_or(0),
                "visual scenario started"
            );
            if spawned {
                let presence = build_presence_frame(self, Vec::new());
                broadcast_world(self, presence);
            }
        }
        let Some(sample) = self.scenario.as_mut().and_then(|driver| driver.sample(now)) else {
            return;
        };
        if sample.suppress_outbound {
            // Arm before the cursor is applied so this tick's pose datagram,
            // including an extra push from the same sample, is not sent.
            self.scenario_drop_until = Some(now + POSE_DROP_HOLD);
            debug!(game_id = %self.game_id, "visual scenario dropped final-rest pose");
        }
        // Cursor and held share one pose, so the grab offset is one sample.
        self.pose_push_deferred = true;
        self.send_bot_cursor(sample);
        if let Some(grab) = sample.grab {
            self.send_bot_grab(grab);
        }
        self.pose_push_deferred = false;
        maybe_push_pose_tick(self);
    }

    fn ensure_scenario_bot(&mut self) -> bool {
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
    fn send_bot_cursor(&mut self, sample: ScenarioSample) {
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

    fn send_bot_grab(&mut self, grab: GrabScript) {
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
