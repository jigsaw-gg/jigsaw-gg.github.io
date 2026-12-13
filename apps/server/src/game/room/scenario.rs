//! Scripted remote pointer. Armed by the first human move, then a 3s wait.

use std::time::{Duration, Instant};

use tracing::{debug, info};

use super::fanout::{broadcast_world, build_presence_frame};
use super::{PlayerRuntime, RoomState, now_ms};
use crate::game::pose_delta::RecipientSync;
use crate::game::scenario::{self, SCENARIO_BOT_ID, SCENARIO_BOT_NAME};
use crate::game::sync_profile::SyncProfile;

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
        self.publish_bot_cursor(sample.x, sample.y, sample.vx, sample.vy);
        if sample.suppress_outbound {
            // Shorter than one tick so the next timer tick delivers the rest
            // pose, while relay pushes in between stay dropped.
            let hold = tick_interval_of(self) / 2;
            self.scenario_drop_until = Some(now + hold.max(Duration::from_millis(1)));
            debug!(game_id = %self.game_id, "visual scenario dropped final-rest pose");
        }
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

    fn publish_bot_cursor(&mut self, x: f32, y: f32, vx: f32, vy: f32) {
        let Some(player) = self.players.get_mut(SCENARIO_BOT_ID) else {
            return;
        };
        if !player.bot {
            return;
        }
        player.online = true;
        player.last_seen = Instant::now();
        let now = now_ms() as f64;
        if self.sync_profile == SyncProfile::Relay {
            player.relay_cursor = Some(player.cursor.snap_absolute(x, y, vx, vy, now));
        } else {
            player.cursor.snap_absolute(x, y, vx, vy, now);
        }
    }
}

fn tick_interval_of(st: &RoomState) -> Duration {
    if st.sync_profile == SyncProfile::Relay {
        crate::game::constants::RELAY_TICK_INTERVAL
    } else {
        crate::game::constants::TICK_INTERVAL
    }
}
