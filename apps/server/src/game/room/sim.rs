use std::sync::Arc;
use std::time::Instant;

use tokio::sync::{Mutex, mpsc};
use tracing::info;

use super::command::handle_command;
use super::tick::tick_once;
use super::{RoomCommand, RoomState};
use crate::game::constants::{RELAY_POSE_PUSH_MIN, TICK_INTERVAL};
use crate::game::sync_profile::SyncProfile;
use crate::game::untangle::anim::UNTANGLE_ANIM_TICK_MS;
use crate::otel;

pub(super) async fn run_sim(
    game_id: String,
    state: Arc<Mutex<RoomState>>,
    mut cmd_rx: mpsc::Receiver<RoomCommand>,
) {
    info!(%game_id, "room sim started");
    let (tick_every, pose_cadence) = {
        let st = state.lock().await;
        let tick_every = if st.sync_profile == SyncProfile::Relay {
            crate::game::constants::RELAY_TICK_INTERVAL
        } else {
            TICK_INTERVAL
        };
        let pose_cadence = st.sync_profile == SyncProfile::Repaired && st.relay_extra_pose_ticks;
        (tick_every, pose_cadence)
    };
    let mut ticker = tokio::time::interval(tick_every);
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut pose_ticker = tokio::time::interval(RELAY_POSE_PUSH_MIN);
    pose_ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    if pose_cadence {
        // The interval completes immediately. The board ticker owns startup.
        pose_ticker.tick().await;
    }
    let mut anim_ticker =
        tokio::time::interval(std::time::Duration::from_millis(UNTANGLE_ANIM_TICK_MS));
    anim_ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    anim_ticker.tick().await;

    loop {
        tokio::select! {
            cmd = cmd_rx.recv() => {
                let Some(cmd) = cmd else { break; };
                let mut st = state.lock().await;
                handle_command(&mut st, cmd);
            }
            _ = ticker.tick() => {
                let mut st = state.lock().await;
                tick_once(&mut st);
            }
            _ = anim_ticker.tick() => {
                let mut st = state.lock().await;
                if super::untangle_anim::animating(&st) {
                    tick_once(&mut st);
                }
            }
            _ = pose_ticker.tick(), if pose_cadence => {
                let mut st = state.lock().await;
                st.drive_scenario(Instant::now());
            }
        }
    }
    otel::clear_game_session_clock(&game_id);
    info!(%game_id, "room sim stopped");
}
