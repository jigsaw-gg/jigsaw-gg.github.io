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
    pub(in crate::game::room) fn world_silent(&self) -> bool {
        self.scenario_silent
    }

    pub(in crate::game::room) fn welcome_board(&self) -> crate::proto::game::v1::BoardSnapshot {
        self.silence_board
            .clone()
            .unwrap_or_else(|| self.board.clone())
    }

    fn drop_webtransport_players(&mut self) {
        self.refuse_webtransport = true;
        let ids: Vec<String> = self
            .players
            .iter()
            .filter(|(_, player)| {
                player.out.as_ref().is_some_and(|out| {
                    out.transport == crate::proto::game::v1::TransportKind::Webtransport
                })
            })
            .map(|(id, _)| id.clone())
            .collect();
        for id in ids {
            crate::game::room::tick::force_release_player(self, &id, "webtransport sabotage");
            if let Some(player) = self.players.get_mut(&id) {
                player.online = false;
                player.out = None;
            }
        }
    }

    fn sync_scenario_silence(&mut self, now: Instant) {
        let silent = self
            .scenario
            .as_ref()
            .is_some_and(|driver| driver.world_silent(now));
        if silent && !self.scenario_silent {
            self.silence_board = Some(self.board.clone());
            info!(game_id = %self.game_id, "visual scenario silenced world traffic");
        }
        if !silent && self.scenario_silent {
            self.silence_board = None;
            for player in self.players.values_mut() {
                player.wants_resync = true;
            }
            info!(game_id = %self.game_id, "visual scenario resumed world traffic");
        }
        self.scenario_silent = silent;
    }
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

    /// First accepted human piece claim.
    pub(in crate::game::room) fn note_human_piece_move(&mut self, player_id: &str) {
        if player_id == SCENARIO_BOT_ID {
            return;
        }
        if let Some(driver) = self.scenario.as_mut() {
            driver.note_piece_move(Instant::now());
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
            let pieces = if code == Some(crate::proto::game::v1::VisualScenario::ReleaseHold as i32)
            {
                scenario_unheld_origins(self)
            } else {
                scenario_piece_centers(self)
            };
            let image_width = self.setup.image_width as f32;
            let cell_w = self.cell_w;
            let cell_h = self.cell_h;
            if let Some(driver) = self.scenario.as_mut() {
                driver.begin(now, geom, image_width, &pieces, cell_w, cell_h);
            }
            let spawn_bot = self
                .scenario
                .as_ref()
                .is_some_and(|driver| driver.spawns_bot());
            let spawned = spawn_bot && self.ensure_scenario_bot();
            info!(
                game_id = %self.game_id,
                scenario = code.unwrap_or(0),
                "visual scenario started"
            );
            if spawned {
                let presence = build_presence_frame(self, Vec::new());
                broadcast_world(self, presence);
            }
            if self
                .scenario
                .as_ref()
                .is_some_and(|driver| driver.refuse_webtransport())
            {
                self.drop_webtransport_players();
            }
        }
        self.sync_scenario_silence(now);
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

fn scenario_piece_centers(st: &RoomState) -> Vec<(u32, f32, f32)> {
    st.board
        .pieces
        .iter()
        .map(|piece| piece_center(st, piece))
        .collect()
}

fn scenario_unheld_origins(st: &RoomState) -> Vec<(u32, f32, f32)> {
    let held: std::collections::HashSet<u32> = st
        .holdings
        .values()
        .flat_map(|hold| hold.members.iter().copied())
        .collect();
    st.board
        .pieces
        .iter()
        .filter(|piece| !held.contains(&piece.piece_index))
        .map(|piece| {
            (
                piece.piece_index,
                piece.x_q as f32 / crate::game::constants::MOTION_Q as f32,
                piece.y_q as f32 / crate::game::constants::MOTION_Q as f32,
            )
        })
        .collect()
}

fn piece_center(st: &RoomState, piece: &crate::proto::game::v1::PieceState) -> (u32, f32, f32) {
    (
        piece.piece_index,
        piece.x_q as f32 / crate::game::constants::MOTION_Q as f32 + st.cell_w * 0.5,
        piece.y_q as f32 / crate::game::constants::MOTION_Q as f32 + st.cell_h * 0.5,
    )
}
