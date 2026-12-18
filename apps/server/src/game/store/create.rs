use std::time::Instant;

use tracing::info;

use super::{GameDefinition, GameStore, StoreError, new_game_id, now_ms};
use crate::game::constants::GAME_TTL;
use crate::game::grid::{choose_grid, setups_equivalent, validate_setup};
use crate::game::save::parse_document;
use crate::proto::game::v1::{
    BoardSnapshot, CreateGameRequest, CreateGameResponse, GetGameResponse, PuzzleSetup,
};

impl GameStore {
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
            creator_display_name: req.creator_display_name,
            created_at_ms: now_ms(),
            last_activity_at: now,
            expires_at: now + GAME_TTL,
            saved_board,
            visual_scenario: crate::game::scenario::known_code(req.visual_scenario),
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
