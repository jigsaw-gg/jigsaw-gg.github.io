//! Browser-reachable unary RPCs on the HTTP port (`:21100`).
//!
//! Transports (WebSocket / WebTransport / …) carry bytes. These HTTP paths
//! expose the *RPC* surface from the protos:
//! - `/game.v1.GameSession/{CreateGame,GetGame,JoinGame,LeaveGame,SaveGame}`
//! - `/game.v1.ImagePalette/AnalyzeImage`
//! - `/game.v1.ImagePalette/AnalyzeAdaptiveBackground`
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

use codec::{connect_error, decode_body, encode_body};

use crate::adaptive_background::{AdaptiveBackground, AdaptiveQuery};
use crate::build_info;
use crate::game::GameStore;
use crate::image_palette::{AnalyzeError, ImagePalette};
use crate::network_glitch::NetworkGlitch;
use crate::otel;
use crate::proto::game::v1::{
    AdaptivePieceHalo, AnalyzeAdaptiveBackgroundRequest, AnalyzeAdaptiveBackgroundResponse,
    AnalyzeImageRequest, AnalyzeImageResponse,
};
use crate::proto::relay::v1::{PingRequest, PongResponse};

mod codec;
mod game_session;

#[derive(Clone)]
pub struct HttpApiState {
    pub games: GameStore,
    pub palette: ImagePalette,
    pub adaptive: AdaptiveBackground,
}

pub fn routes(state: HttpApiState, glitch: NetworkGlitch) -> Router {
    Router::new()
        // Connect-style
        .route(
            "/game.v1.GameSession/CreateGame",
            post(game_session::create_game),
        )
        .route("/game.v1.GameSession/GetGame", post(game_session::get_game))
        .route(
            "/game.v1.GameSession/JoinGame",
            post(game_session::join_game),
        )
        .route(
            "/game.v1.GameSession/LeaveGame",
            post(game_session::leave_game),
        )
        .route(
            "/game.v1.GameSession/SaveGame",
            post(game_session::save_game),
        )
        .route("/game.v1.ImagePalette/AnalyzeImage", post(analyze_image))
        .route(
            "/game.v1.ImagePalette/AnalyzeAdaptiveBackground",
            post(analyze_adaptive_background),
        )
        .route("/relay.v1.RelayControl/Ping", post(relay_ping))
        // Short aliases
        .route("/v1/game/create", post(game_session::create_game))
        .route("/v1/game/get", post(game_session::get_game))
        .route("/v1/game/join", post(game_session::join_game))
        .route("/v1/game/leave", post(game_session::leave_game))
        .route("/v1/game/save", post(game_session::save_game))
        .route("/v1/image/analyze", post(analyze_image))
        .route(
            "/v1/image/adaptive-background",
            post(analyze_adaptive_background),
        )
        .route("/v1/game/{game_id}", get(game_session::get_game_path))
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

async fn analyze_image(
    State(state): State<Arc<HttpApiState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let span = otel::unary_span("ImagePalette.AnalyzeImage");
    async move {
        match decode_body::<AnalyzeImageRequest>(&headers, &body) {
            Ok((req, fmt)) => match state.palette.analyze(&req.image_url).await {
                Ok(palette) => encode_body(
                    &AnalyzeImageResponse {
                        sampled_hex: palette.sampled_hex,
                        contrast_hex: palette.contrast_hex,
                    },
                    fmt,
                ),
                Err(err) => {
                    let (status, code) = match err {
                        AnalyzeError::Invalid(_) => (StatusCode::BAD_REQUEST, "invalid_argument"),
                        AnalyzeError::Failed(_) => (StatusCode::BAD_GATEWAY, "unavailable"),
                    };
                    connect_error(status, code, err.message().to_string(), fmt)
                }
            },
            Err(resp) => *resp,
        }
    }
    .instrument(span)
    .await
}

async fn analyze_adaptive_background(
    State(state): State<Arc<HttpApiState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let span = otel::unary_span("ImagePalette.AnalyzeAdaptiveBackground");
    async move {
        match decode_body::<AnalyzeAdaptiveBackgroundRequest>(&headers, &body) {
            Ok((req, fmt)) => match state
                .adaptive
                .analyze(AdaptiveQuery {
                    image_url: req.image_url,
                    image_width: req.image_width,
                    image_height: req.image_height,
                    piece_count: req.piece_count,
                    seed: req.seed,
                })
                .await
            {
                Ok(map) => encode_body(
                    &AnalyzeAdaptiveBackgroundResponse {
                        block_size: map.block_size,
                        image_width: map.image_width,
                        image_height: map.image_height,
                        cols: map.cols,
                        rows: map.rows,
                        cell_w: map.cell_w,
                        cell_h: map.cell_h,
                        pieces: map
                            .pieces
                            .into_iter()
                            .map(|piece| AdaptivePieceHalo {
                                col: piece.col,
                                row: piece.row,
                                origin_x: piece.origin_x,
                                origin_y: piece.origin_y,
                                width: piece.width,
                                height: piece.height,
                                rgba_base64: piece.rgba_base64,
                            })
                            .collect(),
                    },
                    fmt,
                ),
                Err(err) => {
                    let (status, code) = match err {
                        crate::adaptive_background::AnalyzeError::Invalid(_) => {
                            (StatusCode::BAD_REQUEST, "invalid_argument")
                        }
                        crate::adaptive_background::AnalyzeError::Failed(_) => {
                            (StatusCode::BAD_GATEWAY, "unavailable")
                        }
                    };
                    connect_error(status, code, err.message().to_string(), fmt)
                }
            },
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
