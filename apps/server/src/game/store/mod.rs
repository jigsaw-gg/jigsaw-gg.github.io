//! Shared in-memory game definitions + live rooms.
//!
//! One [`GameStore`] is cloned into every HTTP / play transport task so all
//! clients observe the same authoritative state.

use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use dashmap::DashMap;
use tracing::{info, warn};

use crate::game::constants::GAME_TTL;
use crate::game::room::RoomHandle;
use crate::proto::game::v1::{BoardSnapshot, PuzzleSetup};

mod create;
mod session;

#[cfg(test)]
mod tests;

#[derive(Debug, Clone)]
pub struct GameDefinition {
    pub game_id: String,
    pub setup: PuzzleSetup,
    pub cols: u32,
    pub rows: u32,
    pub creator_player_id: String,
    pub creator_display_name: String,
    pub created_at_ms: i64,
    pub last_activity_at: Instant,
    pub expires_at: Instant,
    /// Resting board applied when the live room is first created.
    pub saved_board: Option<BoardSnapshot>,
    /// Dev visual scenario. 0 is a normal game. The first CreateGame wins.
    pub visual_scenario: i32,
}

impl GameDefinition {
    pub fn expires_at_ms(&self) -> i64 {
        let elapsed = self.expires_at.saturating_duration_since(Instant::now());
        // Convert absolute Instant to wall clock via created offset.
        now_ms() + elapsed.as_millis() as i64
    }

    pub fn is_expired(&self) -> bool {
        Instant::now() >= self.expires_at
    }

    pub fn touch(&mut self) {
        let now = Instant::now();
        self.last_activity_at = now;
        self.expires_at = now + GAME_TTL;
    }
}

#[derive(Clone)]
pub struct GameStore {
    inner: Arc<GameStoreInner>,
}

struct GameStoreInner {
    definitions: DashMap<String, GameDefinition>,
    rooms: DashMap<String, Arc<RoomHandle>>,
    presentation_delay_ms: u32,
    sync_profile: crate::game::sync_profile::SyncProfile,
    relay_extra_pose_ticks: bool,
}

impl GameStore {
    pub fn new(
        presentation_delay_ms: u32,
        sync_profile: crate::game::sync_profile::SyncProfile,
        relay_extra_pose_ticks: bool,
    ) -> Self {
        let store = Self {
            inner: Arc::new(GameStoreInner {
                definitions: DashMap::new(),
                rooms: DashMap::new(),
                presentation_delay_ms,
                sync_profile,
                relay_extra_pose_ticks,
            }),
        };
        store.spawn_janitor();
        store
    }

    fn spawn_janitor(&self) {
        let store = self.clone();
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(30));
            loop {
                interval.tick().await;
                store.sweep().await;
            }
        });
    }

    async fn sweep(&self) {
        let expired: Vec<String> = self
            .inner
            .definitions
            .iter()
            .filter(|e| e.value().is_expired())
            .map(|e| e.key().clone())
            .collect();

        for game_id in expired {
            warn!(%game_id, "game TTL expired — dropping definition and room");
            self.inner.rooms.remove(&game_id);
            self.inner.definitions.remove(&game_id);
        }

        let empty_rooms: Vec<String> = {
            let mut ids = Vec::new();
            for entry in self.inner.rooms.iter() {
                if entry.value().should_destroy().await {
                    ids.push(entry.key().clone());
                }
            }
            ids
        };
        for game_id in empty_rooms {
            info!(%game_id, "destroying empty room after grace");
            self.inner.rooms.remove(&game_id);
        }
    }

    pub fn touch_activity(&self, game_id: &str) {
        if let Some(mut def) = self.inner.definitions.get_mut(game_id) {
            def.touch();
        }
    }
}

#[derive(Debug)]
pub enum StoreError {
    NotFound,
    Expired,
    Conflict(String),
    Invalid(String),
}

impl StoreError {
    pub fn message(&self) -> String {
        match self {
            Self::NotFound => "game not found".into(),
            Self::Expired => "game expired".into(),
            Self::Conflict(m) | Self::Invalid(m) => m.clone(),
        }
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn new_game_id() -> String {
    crate::id::new_crockford_base32_id()
}
