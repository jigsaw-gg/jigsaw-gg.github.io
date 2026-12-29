use std::sync::Arc;

use tracing::info;

use super::{GameStore, StoreError, now_ms};
use crate::game::room::{PlayerOut, RoomHandle};
use crate::proto::game::v1::{
    BoardSnapshot, JoinGameRequest, JoinGameResponse, LeaveGameResponse, PlayEndpoints, PlayerInfo,
    PuzzleSetup, SaveGameResponse, TransportKind, TransportPreference,
};

impl GameStore {
    pub async fn join_game(&self, req: JoinGameRequest) -> Result<JoinGameResponse, StoreError> {
        if req.game_id.is_empty() || req.player_id.is_empty() {
            return Err(StoreError::Invalid("game_id and player_id required".into()));
        }

        let (
            setup,
            cols,
            rows,
            expires_at_ms,
            saved_board,
            visual_scenario,
            creator_player_id,
            creator_display_name,
        ) = {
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
                def.visual_scenario,
                def.creator_player_id.clone(),
                def.creator_display_name.clone(),
            )
        };

        let room = self.ensure_room(
            &req.game_id,
            setup.clone(),
            cols,
            rows,
            saved_board,
            visual_scenario,
            creator_player_id.clone(),
            creator_display_name,
        );
        if !req.observer {
            room.register_player(req.player_id.clone(), req.display_name.clone())
                .await
                .map_err(StoreError::Invalid)?;
        }
        let board = room.board_snapshot().await;
        let players = room.player_infos().await;

        let (negotiated, play) = self.play_endpoints(
            &req.game_id,
            &req.player_id,
            req.preferred_transport,
            req.observer,
        );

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
            creator_player_id,
            observer: req.observer,
        })
    }

    pub async fn leave_game(
        &self,
        game_id: &str,
        player_id: &str,
    ) -> Result<LeaveGameResponse, StoreError> {
        if let Some(room) = self.inner.rooms.get(game_id) {
            room.detach(player_id, true, 0).await;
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

    #[allow(clippy::too_many_arguments)]
    fn ensure_room(
        &self,
        game_id: &str,
        setup: PuzzleSetup,
        cols: u32,
        rows: u32,
        saved_board: Option<BoardSnapshot>,
        visual_scenario: i32,
        creator_player_id: String,
        creator_display_name: String,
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
            visual_scenario,
            saved_board,
            creator_player_id,
            creator_display_name,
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
        self.attach_play(game_id, player_id, display_name, out, false)
            .await
    }

    pub async fn attach_observer(
        &self,
        game_id: &str,
        observer_id: &str,
        out: PlayerOut,
    ) -> Result<
        (
            BoardSnapshot,
            Vec<PlayerInfo>,
            crate::proto::game::v1::StreamFrame,
        ),
        StoreError,
    > {
        self.attach_play(game_id, observer_id, "", out, true).await
    }

    async fn attach_play(
        &self,
        game_id: &str,
        player_id: &str,
        display_name: &str,
        out: PlayerOut,
        observer: bool,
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
        let visual_scenario = def.visual_scenario;
        let creator_player_id = def.creator_player_id.clone();
        let creator_display_name = def.creator_display_name.clone();
        drop(def);

        self.touch_activity(game_id);
        let room = self.ensure_room(
            game_id,
            setup,
            cols,
            rows,
            saved_board,
            visual_scenario,
            creator_player_id,
            creator_display_name,
        );
        let attached = if observer {
            room.attach_observer(player_id.to_string(), out)
                .await
                .map_err(StoreError::Invalid)?
        } else {
            room.attach(player_id.to_string(), display_name.to_string(), out)
                .await
                .map_err(StoreError::Invalid)?
        };
        Ok((attached.board, attached.players, attached.welcome))
    }

    fn play_endpoints(
        &self,
        game_id: &str,
        player_id: &str,
        preferred: i32,
        observer: bool,
    ) -> (TransportKind, PlayEndpoints) {
        // Path + query only — client owns scheme/host/port for WT and WS bases.
        let mut path = format!(
            "/game?game_id={}&player_id={}",
            urlencoding_lite(game_id),
            urlencoding_lite(player_id),
        );
        if observer {
            path.push_str("&observer=1");
        }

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
