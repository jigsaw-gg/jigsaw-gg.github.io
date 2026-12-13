//! Browser-reachable unary RPCs on the HTTP port (`:21100`).
//!
//! Transports (WebSocket / WebTransport / …) carry bytes. These HTTP paths
//! expose the *RPC* surface from the protos:
//! - `/game.v1.GameSession/{CreateGame,GetGame,JoinGame,LeaveGame,SaveGame}`
//! - `/relay.v1.RelayControl/Ping`
//!
//! Short aliases under `/v1/...` are also registered.
//! Bodies: JSON (`application/json`, camelCase) or protobuf (`application/proto`).

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use tracing::Instrument;

use codec::{BodyFormat, decode_body, encode_body, store_error};

use crate::build_info;
use crate::game::GameStore;
use crate::network_glitch::NetworkGlitch;
use crate::otel;
use crate::proto::game::v1::{
    CreateGameRequest, GetGameRequest, JoinGameRequest, LeaveGameRequest, SaveGameRequest,
};
use crate::proto::relay::v1::{PingRequest, PongResponse};

mod codec;

#[derive(Clone)]
pub struct HttpApiState {
    pub games: GameStore,
}

pub fn routes(state: HttpApiState, glitch: NetworkGlitch) -> Router {
    Router::new()
        // Connect-style
        .route("/game.v1.GameSession/CreateGame", post(create_game))
        .route("/game.v1.GameSession/GetGame", post(get_game))
        .route("/game.v1.GameSession/JoinGame", post(join_game))
        .route("/game.v1.GameSession/LeaveGame", post(leave_game))
        .route("/game.v1.GameSession/SaveGame", post(save_game))
        .route("/relay.v1.RelayControl/Ping", post(relay_ping))
        // Short aliases
        .route("/v1/game/create", post(create_game))
        .route("/v1/game/get", post(get_game))
        .route("/v1/game/join", post(join_game))
        .route("/v1/game/leave", post(leave_game))
        .route("/v1/game/save", post(save_game))
        .route("/v1/game/{game_id}", get(get_game_path))
        .route("/v1/relay/ping", post(relay_ping))
        .route("/v1/build", get(get_build))
        .route_layer(middleware::from_fn_with_state(glitch, apply_rest_latency))
        .with_state(Arc::new(state))
}

/// One-way delay on the request, then again on the response. Never drops.
async fn apply_rest_latency(
    State(glitch): State<NetworkGlitch>,
    request: Request,
    next: Next,
) -> Response {
    glitch.delay_one_way().await;
    let response = next.run(request).await;
    glitch.delay_one_way().await;
    response
}

async fn get_build() -> Response {
    let info = build_info::build_info();
    (
        StatusCode::OK,
        [(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        )],
        serde_json::to_vec(info).unwrap_or_default(),
    )
        .into_response()
}

// ===== GameSession ==========================================================

async fn create_game(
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

async fn get_game(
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

async fn get_game_path(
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

async fn join_game(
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

async fn save_game(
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

async fn leave_game(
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

// ===== RelayControl =========================================================

async fn relay_ping(
    State(_state): State<Arc<HttpApiState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let span = otel::unary_span("RelayControl.Ping");
    async move {
        match decode_body::<PingRequest>(&headers, &body) {
            Ok((req, fmt)) => {
                let server_time_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0);
                encode_body(
                    &PongResponse {
                        nonce: req.nonce,
                        server_time_ms,
                    },
                    fmt,
                )
            }
            Err(resp) => *resp,
        }
    }
    .instrument(span)
    .await
}
