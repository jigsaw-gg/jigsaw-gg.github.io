//! Scripted remote pointer. Armed by the first human move, then a 3s wait.

use std::time::{Duration, Instant};

use tracing::{debug, info};

use super::fanout::{broadcast_world, build_presence_frame};
use super::input::apply_client_input;
use super::{PlayerRuntime, RoomState};
use crate::game::constants::MOTION_Q;
use crate::game::pose_delta::RecipientSync;
use crate::game::scenario::{self, ScenarioSample, SCENARIO_BOT_ID, SCENARIO_BOT_NAME};
use crate::proto::game::v1::{client_envelope, ClientEnvelope, CursorUpdate, MotionSample};

/// Shorter than both world tick intervals (50 ms relay, 100 ms repaired) so the
/// next timer tick still sends the pose, and long enough that an extra relay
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
            // including a relay push from the same sample, is not sent.
            self.scenario_drop_until = Some(now + POSE_DROP_HOLD);
            debug!(game_id = %self.game_id, "visual scenario dropped final-rest pose");
        }
        self.send_bot_cursor(sample);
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
                bot: true,
                last_seen: Instant::now(),
                last_seq: 0,
                last_motion_seq: 0,
                cursor: crate::game::motion::Trajectory::default(),
                held: crate::game::motion::Trajectory::default(),
                relay_cursor: None,
                relay_held: None,
                out: None,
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
