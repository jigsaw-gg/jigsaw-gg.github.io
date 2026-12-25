//! Scripted remote pointer. Armed by the first human move, then a 3s wait.

use std::time::{Duration, Instant};

use tracing::{debug, info};

use super::fanout::{broadcast_world, build_presence_frame};
use super::tick::maybe_push_pose_tick;
use super::{PlayerRuntime, RoomState};
use crate::game::scenario::{self, SCENARIO_BOT_ID, StormLink};

mod bot;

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
        loop {
            let Some(sample) = self.scenario.as_mut().and_then(|driver| driver.sample(now)) else {
                return;
            };
            if sample.suppress_outbound {
                // Arm before the cursor is applied so this tick's pose datagram,
                // including an extra push from the same sample, is not sent.
                self.scenario_drop_until = Some(now + POSE_DROP_HOLD);
                debug!(game_id = %self.game_id, "visual scenario dropped final-rest pose");
            }
            match sample.link {
                StormLink::Drop | StormLink::Leave => {
                    self.apply_storm_link(sample.link);
                    if sample.link == StormLink::Leave {
                        return;
                    }
                    continue;
                }
                StormLink::Attach => {
                    self.apply_storm_link(sample.link);
                }
                StormLink::Stay => {}
            }
            // Cursor and held share one pose, so the grab offset is one sample.
            self.pose_push_deferred = true;
            if sample.send_cursor {
                self.send_bot_cursor(sample);
            }
            if let Some(grab) = sample.grab {
                self.send_bot_grab(grab);
            }
            if sample.stale_held {
                self.send_bot_stale_held(sample);
            }
            self.pose_push_deferred = false;
            maybe_push_pose_tick(self);
            return;
        }
    }
}
