//! Shared in-memory game definitions + live rooms.
//!
//! One [`GameStore`] is cloned into every HTTP / play transport task so all
//! clients observe the same authoritative state.

use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use dashmap::DashMap;
use tracing::{info, warn};

use crate::game::constants::GAME_TTL;
use crate::game::grid::{choose_grid, setups_equivalent, validate_setup};
use crate::game::room::{PlayerOut, RoomHandle};
use crate::game::save::parse_document;
use crate::proto::game::v1::{
    BoardSnapshot, CreateGameRequest, CreateGameResponse, GetGameResponse, JoinGameRequest,
    JoinGameResponse, LeaveGameResponse, PlayEndpoints, PlayerInfo, PuzzleSetup, SaveGameResponse,
    TransportKind, TransportPreference,
};

#[derive(Debug, Clone)]
pub struct GameDefinition {
    pub game_id: String,
    pub setup: PuzzleSetup,
    pub cols: u32,
    pub rows: u32,
    pub creator_player_id: String,
    pub created_at_ms: i64,
    pub last_activity_at: Instant,
    pub expires_at: Instant,
    /// Resting board applied when the live room is first created.
    pub saved_board: Option<BoardSnapshot>,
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

    pub fn create_game(&self, req: CreateGameRequest) -> Result<CreateGameResponse, StoreError> {
        let (setup, saved_board) = resolve_create(&req).map_err(StoreError::Invalid)?;
        let (cols, rows) = choose_grid(setup.piece_count, setup.image_width, setup.image_height);
        let game_id = if req.game_id.is_empty() {
            new_game_id()
        } else {
            req.game_id
        };

        if let Some(existing) = self.inner.definitions.get(&game_id) {
            if setups_equivalent(&existing.setup, &setup) {
                let mut owned = existing.clone();
                drop(existing);
                if let Some(mut e) = self.inner.definitions.get_mut(&game_id) {
                    e.touch();
                    owned = e.clone();
                }
                return Ok(CreateGameResponse {
                    game_id: owned.game_id.clone(),
                    setup: Some(owned.setup.clone()),
                    created_at_ms: owned.created_at_ms,
                    expires_at_ms: owned.expires_at_ms(),
                    cols: owned.cols,
                    rows: owned.rows,
                });
            }
            return Err(StoreError::Conflict(
                "game_id exists with different setup".into(),
            ));
        }

        let now = Instant::now();
        let def = GameDefinition {
            game_id: game_id.clone(),
            setup: setup.clone(),
            cols,
            rows,
            creator_player_id: req.creator_player_id,
            created_at_ms: now_ms(),
            last_activity_at: now,
            expires_at: now + GAME_TTL,
            saved_board,
        };

        self.inner.definitions.insert(game_id.clone(), def.clone());
        info!(%game_id, cols, rows, "CreateGame");

        Ok(CreateGameResponse {
            game_id,
            setup: Some(setup),
            created_at_ms: def.created_at_ms,
            expires_at_ms: def.expires_at_ms(),
            cols,
            rows,
        })
    }

    pub fn get_game(&self, game_id: &str) -> Result<GetGameResponse, StoreError> {
        let def = self
            .inner
            .definitions
            .get(game_id)
            .ok_or(StoreError::NotFound)?;
        let expired = def.is_expired();
        Ok(GetGameResponse {
            game_id: def.game_id.clone(),
            setup: Some(def.setup.clone()),
            created_at_ms: def.created_at_ms,
            expires_at_ms: def.expires_at_ms(),
            cols: def.cols,
            rows: def.rows,
            creator_player_id: def.creator_player_id.clone(),
            expired,
        })
    }

    pub async fn join_game(&self, req: JoinGameRequest) -> Result<JoinGameResponse, StoreError> {
        if req.game_id.is_empty() || req.player_id.is_empty() {
            return Err(StoreError::Invalid("game_id and player_id required".into()));
        }

        let (setup, cols, rows, expires_at_ms, saved_board) = {
            let mut def = self
                .inner
                .definitions
                .get_mut(&req.game_id)
                .ok_or(StoreError::NotFound)?;
            if def.is_expired() {
                return Err(StoreError::Expired);
            }
            def.touch();
            (
                def.setup.clone(),
                def.cols,
                def.rows,
                def.expires_at_ms(),
                def.saved_board.clone(),
            )
        };

        let room = self.ensure_room(&req.game_id, setup.clone(), cols, rows, saved_board);
        room.register_player(req.player_id.clone(), req.display_name.clone())
            .await
            .map_err(StoreError::Invalid)?;
        let board = room.board_snapshot().await;
        let players = room.player_infos().await;

        let (negotiated, play) =
            self.play_endpoints(&req.game_id, &req.player_id, req.preferred_transport);

        Ok(JoinGameResponse {
            game_id: req.game_id,
            player_id: req.player_id,
            setup: Some(setup),
            cols,
            rows,
            server_time_ms: now_ms(),
            expires_at_ms,
            board: Some(board),
            players,
            play: Some(play),
            negotiated_transport: negotiated as i32,
        })
    }

    pub async fn leave_game(
        &self,
        game_id: &str,
        player_id: &str,
    ) -> Result<LeaveGameResponse, StoreError> {
        if let Some(room) = self.inner.rooms.get(game_id) {
            room.detach(player_id, true).await;
        }
        self.touch_activity(game_id);
        Ok(LeaveGameResponse {})
    }

    pub async fn save_game(
        &self,
        game_id: &str,
        player_id: &str,
    ) -> Result<SaveGameResponse, StoreError> {
        if game_id.is_empty() || player_id.is_empty() {
            return Err(StoreError::Invalid("game_id and player_id required".into()));
        }
        let room = self.room(game_id).ok_or(StoreError::NotFound)?;
        let state = room.state.lock().await;
        if !state.has_player(player_id) {
            return Err(StoreError::Invalid("player is not in this game".into()));
        }
        let save_json = state.save_document().map_err(StoreError::Invalid)?;
        Ok(SaveGameResponse {
            save_json,
            filename: format!("jigsaw-{game_id}.json"),
        })
    }

    fn ensure_room(
        &self,
        game_id: &str,
        setup: PuzzleSetup,
        cols: u32,
        rows: u32,
        saved_board: Option<BoardSnapshot>,
    ) -> Arc<RoomHandle> {
        if let Some(existing) = self.inner.rooms.get(game_id) {
            return existing.clone();
        }
        let room = RoomHandle::spawn(
            game_id.to_string(),
            setup,
            cols,
            rows,
            self.inner.presentation_delay_ms,
            self.inner.sync_profile,
            self.inner.relay_extra_pose_ticks,
            saved_board,
        );
        self.inner.rooms.insert(game_id.to_string(), room.clone());
        info!(%game_id, "live room created");
        room
    }

    pub fn room(&self, game_id: &str) -> Option<Arc<RoomHandle>> {
        self.inner.rooms.get(game_id).map(|r| r.clone())
    }

    pub async fn attach_player(
        &self,
        game_id: &str,
        player_id: &str,
        display_name: &str,
        out: PlayerOut,
    ) -> Result<
        (
            BoardSnapshot,
            Vec<PlayerInfo>,
            crate::proto::game::v1::StreamFrame,
        ),
        StoreError,
    > {
        let def = self
            .inner
            .definitions
            .get(game_id)
            .ok_or(StoreError::NotFound)?;
        if def.is_expired() {
            return Err(StoreError::Expired);
        }
        let setup = def.setup.clone();
        let cols = def.cols;
        let rows = def.rows;
        let saved_board = def.saved_board.clone();
        drop(def);

        self.touch_activity(game_id);
        let room = self.ensure_room(game_id, setup, cols, rows, saved_board);
        let attached = room
            .attach(player_id.to_string(), display_name.to_string(), out)
            .await
            .map_err(StoreError::Invalid)?;
        Ok((attached.board, attached.players, attached.welcome))
    }

    fn play_endpoints(
        &self,
        game_id: &str,
        player_id: &str,
        preferred: i32,
    ) -> (TransportKind, PlayEndpoints) {
        // Path + query only — client owns scheme/host/port for WT and WS bases.
        let path = format!(
            "/game?game_id={}&player_id={}",
            urlencoding_lite(game_id),
            urlencoding_lite(player_id),
        );

        let negotiated = match TransportPreference::try_from(preferred).unwrap_or_default() {
            TransportPreference::Websocket => TransportKind::Websocket,
            _ => TransportKind::Webtransport,
        };

        (
            negotiated,
            PlayEndpoints {
                webtransport_path: path.clone(),
                websocket_path: path,
            },
        )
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

fn urlencoding_lite(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => {
                out.push('%');
                out.push(char::from(nibble(b >> 4)));
                out.push(char::from(nibble(b & 0xf)));
            }
        }
    }
    out
}

fn nibble(n: u8) -> u8 {
    if n < 10 { b'0' + n } else { b'A' + (n - 10) }
}

/// A save document supplies setup and the resting board. A request setup, when
/// its image URL is set, must describe the same puzzle.
fn resolve_create(req: &CreateGameRequest) -> Result<(PuzzleSetup, Option<BoardSnapshot>), String> {
    let save_json = req.save_json.trim();
    if save_json.is_empty() {
        let setup = req
            .setup
            .clone()
            .ok_or_else(|| "setup required".to_string())?;
        validate_setup(&setup)?;
        return Ok((setup, None));
    }
    let parsed = parse_document(save_json)?;
    if let Some(requested) = req.setup.as_ref()
        && !requested.image_url.is_empty()
        && !setups_equivalent(requested, &parsed.setup)
    {
        return Err("setup does not match the save document".into());
    }
    Ok((parsed.setup, Some(parsed.board)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(rotation_enabled: bool) -> CreateGameRequest {
        CreateGameRequest {
            game_id: "rot-game".into(),
            creator_player_id: "p1".into(),
            creator_display_name: "P1".into(),
            setup: Some(PuzzleSetup {
                image_url: "https://example.test/p.png".into(),
                image_width: 600,
                image_height: 500,
                piece_count: 30,
                seed: 5,
                rotation_enabled,
            }),
            save_json: String::new(),
        }
    }

    #[tokio::test]
    async fn create_with_different_rotation_mode_conflicts() {
        let store = GameStore::new(100, crate::game::sync_profile::SyncProfile::Repaired, true);
        let created = store.create_game(request(true)).unwrap();
        assert!(created.setup.unwrap().rotation_enabled);
        assert!(store.create_game(request(true)).is_ok());
        assert!(matches!(
            store.create_game(request(false)),
            Err(StoreError::Conflict(_))
        ));
        assert!(
            store
                .get_game("rot-game")
                .unwrap()
                .setup
                .unwrap()
                .rotation_enabled
        );
    }

    #[tokio::test]
    async fn save_round_trip_restores_groups_and_positions() {
        let store = GameStore::new(100, crate::game::sync_profile::SyncProfile::Repaired, true);
        let created = store.create_game(request(false)).unwrap();
        let join = JoinGameRequest {
            game_id: created.game_id.clone(),
            player_id: "p1".into(),
            display_name: "P1".into(),
            preferred_transport: TransportPreference::Websocket as i32,
        };
        let joined = store.join_game(join).await.unwrap();
        let live = joined.board.unwrap();
        let saved = store.save_game(&created.game_id, "p1").await.unwrap();
        assert!(saved.filename.ends_with(".json"));

        let loaded_id = "loaded";
        store
            .create_game(CreateGameRequest {
                game_id: loaded_id.into(),
                creator_player_id: "p2".into(),
                creator_display_name: "P2".into(),
                setup: created.setup.clone(),
                save_json: saved.save_json,
            })
            .unwrap();
        let restored = store
            .join_game(JoinGameRequest {
                game_id: loaded_id.into(),
                player_id: "p2".into(),
                display_name: "P2".into(),
                preferred_transport: TransportPreference::Websocket as i32,
            })
            .await
            .unwrap()
            .board
            .unwrap();
        assert_eq!(restored.pieces.len(), live.pieces.len());
        for (got, want) in restored.pieces.iter().zip(&live.pieces) {
            assert_eq!(got.piece_index, want.piece_index);
            assert_eq!(
                (got.x_q, got.y_q, got.group_id),
                (want.x_q, want.y_q, want.group_id)
            );
            assert_eq!(got.rotation, want.rotation);
        }
    }

    #[tokio::test]
    async fn save_rejects_a_player_who_has_not_joined() {
        let store = GameStore::new(100, crate::game::sync_profile::SyncProfile::Repaired, true);
        let created = store.create_game(request(false)).unwrap();
        assert!(matches!(
            store.save_game(&created.game_id, "p1").await,
            Err(StoreError::NotFound)
        ));
        store
            .join_game(JoinGameRequest {
                game_id: created.game_id.clone(),
                player_id: "p1".into(),
                display_name: "P1".into(),
                preferred_transport: 0,
            })
            .await
            .unwrap();
        assert!(matches!(
            store.save_game(&created.game_id, "other").await,
            Err(StoreError::Invalid(_))
        ));
    }

    #[tokio::test]
    async fn create_rejects_a_save_whose_setup_disagrees() {
        let store = GameStore::new(100, crate::game::sync_profile::SyncProfile::Repaired, true);
        let created = store.create_game(request(false)).unwrap();
        let setup = created.setup.unwrap();
        let board = crate::game::grid::initial_board(&setup, created.cols, created.rows);
        let save_json =
            crate::game::save::document_from_board(&setup, created.cols, created.rows, &board)
                .unwrap();
        let mut other = setup.clone();
        other.seed = other.seed.wrapping_add(1);
        let err = store.create_game(CreateGameRequest {
            game_id: "other".into(),
            creator_player_id: "p1".into(),
            creator_display_name: "P1".into(),
            setup: Some(other),
            save_json,
        });
        assert!(matches!(err, Err(StoreError::Invalid(_))));
    }
}
