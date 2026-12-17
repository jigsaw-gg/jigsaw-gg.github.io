//! GameSession unary handlers.

use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::State;
use axum::http::HeaderMap;
use axum::response::Response;
use tracing::Instrument;

use super::HttpApiState;
use super::codec::{BodyFormat, decode_body, encode_body, store_error};
use crate::otel;
use crate::proto::game::v1::{
    CreateGameRequest, GetGameRequest, JoinGameRequest, LeaveGameRequest, SaveGameRequest,
};

pub(super) async fn create_game(
    State(state): State<Arc<HttpApiState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let span = otel::unary_span("GameSession.CreateGame");
    async move {
        match decode_body::<CreateGameRequest>(&headers, &body) {
            Ok((req, fmt)) => {
                otel::record_game_id(&req.game_id);
                match state.games.create_game(req) {
                    Ok(res) => {
                        otel::record_game_id(&res.game_id);
                        encode_body(&res, fmt)
                    }
                    Err(err) => store_error(err, fmt),
                }
            }
            Err(resp) => *resp,
        }
    }
    .instrument(span)
    .await
}

pub(super) async fn get_game(
    State(state): State<Arc<HttpApiState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let span = otel::unary_span("GameSession.GetGame");
    async move {
        match decode_body::<GetGameRequest>(&headers, &body) {
            Ok((req, fmt)) => {
                otel::record_game_id(&req.game_id);
                match state.games.get_game(&req.game_id) {
                    Ok(res) => encode_body(&res, fmt),
                    Err(err) => store_error(err, fmt),
                }
            }
            Err(resp) => *resp,
        }
    }
    .instrument(span)
    .await
}

pub(super) async fn get_game_path(
    State(state): State<Arc<HttpApiState>>,
    axum::extract::Path(game_id): axum::extract::Path<String>,
) -> Response {
    let span = otel::unary_span("GameSession.GetGame");
    async move {
        otel::record_game_id(&game_id);
        match state.games.get_game(&game_id) {
            Ok(res) => encode_body(&res, BodyFormat::Json),
            Err(err) => store_error(err, BodyFormat::Json),
        }
    }
    .instrument(span)
    .await
}

pub(super) async fn join_game(
    State(state): State<Arc<HttpApiState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let span = otel::unary_span("GameSession.JoinGame");
    async move {
        match decode_body::<JoinGameRequest>(&headers, &body) {
            Ok((req, fmt)) => {
                otel::record_game_id(&req.game_id);
                match state.games.join_game(req).await {
                    Ok(res) => encode_body(&res, fmt),
                    Err(err) => store_error(err, fmt),
                }
            }
            Err(resp) => *resp,
        }
    }
    .instrument(span)
    .await
}

pub(super) async fn save_game(
    State(state): State<Arc<HttpApiState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let span = otel::unary_span("GameSession.SaveGame");
    async move {
        match decode_body::<SaveGameRequest>(&headers, &body) {
            Ok((req, fmt)) => {
                otel::record_game_id(&req.game_id);
                match state.games.save_game(&req.game_id, &req.player_id).await {
                    Ok(res) => encode_body(&res, fmt),
                    Err(err) => store_error(err, fmt),
                }
            }
            Err(resp) => *resp,
        }
    }
    .instrument(span)
    .await
}

pub(super) async fn leave_game(
    State(state): State<Arc<HttpApiState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let span = otel::unary_span("GameSession.LeaveGame");
    async move {
        match decode_body::<LeaveGameRequest>(&headers, &body) {
            Ok((req, fmt)) => {
                otel::record_game_id(&req.game_id);
                match state.games.leave_game(&req.game_id, &req.player_id).await {
                    Ok(res) => encode_body(&res, fmt),
                    Err(err) => store_error(err, fmt),
                }
            }
            Err(resp) => *resp,
        }
    }
    .instrument(span)
    .await
}
