use crate::adaptive_background::AdaptiveBackground;
use crate::game::GameStore;
use crate::game::handle_websocket_game;
use crate::glitch_egress::{GlitchInboundQueue, GlitchOutboundPipe};
use crate::hub::{Hub, TransportKind};
use crate::image_palette::ImagePalette;
use crate::network_glitch::NetworkGlitch;
use crate::transport::http_api::{self, HttpApiState};
use axum::Router;
use axum::extract::ws::{Message, WebSocket};
use axum::extract::{Query, State, WebSocketUpgrade};
use axum::response::IntoResponse;
use axum::routing::get;
use bytes::Bytes;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use std::sync::Arc;
use tower_http::cors::CorsLayer;
use tower_http::trace::TraceLayer;
use tracing::{debug, info, warn};

#[derive(Clone)]
pub struct HttpState {
    pub hub: Hub,
    pub games: GameStore,
    pub network_glitch: NetworkGlitch,
    pub palette: ImagePalette,
    pub adaptive: AdaptiveBackground,
}

#[derive(Debug, Deserialize)]
pub struct WsQuery {
    #[serde(default)]
    pub room: Option<String>,
    #[serde(default)]
    pub client_id: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct GameWsQuery {
    #[serde(default)]
    pub game_id: Option<String>,
    #[serde(default)]
    pub player_id: Option<String>,
    #[serde(default)]
    pub observer: Option<String>,
}

pub fn router(state: HttpState) -> Router {
    let api = http_api::routes(
        HttpApiState {
            games: state.games.clone(),
            palette: state.palette.clone(),
            adaptive: state.adaptive.clone(),
        },
        state.network_glitch.clone(),
    );
    Router::new()
        .route("/", get(|| async { "jigsaw-gg-server\n" }))
        .route("/healthz", get(|| async { "ok" }))
        .route("/ws", get(ws_upgrade))
        .route("/game", get(game_ws_upgrade))
        .with_state(Arc::new(state))
        .merge(api)
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http())
}

async fn ws_upgrade(
    ws: WebSocketUpgrade,
    State(state): State<Arc<HttpState>>,
    Query(query): Query<WsQuery>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, state, query))
}

async fn game_ws_upgrade(
    ws: WebSocketUpgrade,
    State(state): State<Arc<HttpState>>,
    Query(query): Query<GameWsQuery>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| async move {
        let game_id = query.game_id.unwrap_or_default();
        let player_id = query.player_id.unwrap_or_default();
        let observer = matches!(query.observer.as_deref(), Some("1") | Some("true"));
        if game_id.is_empty() || player_id.is_empty() {
            warn!("ws /game missing game_id or player_id");
            return;
        }
        handle_websocket_game(
            socket,
            state.games.clone(),
            game_id,
            player_id,
            observer,
            state.network_glitch.clone(),
        )
        .await;
    })
}

async fn handle_socket(socket: WebSocket, state: Arc<HttpState>, query: WsQuery) {
    let room = query
        .room
        .unwrap_or_else(|| state.hub.default_room().to_string());
    let (client_id, room, mut outbound) =
        state
            .hub
            .join(room, query.client_id, TransportKind::WebSocket);

    info!(%client_id, %room, "websocket client connected");

    let (mut sink, mut stream) = socket.split();

    let hub = state.hub.clone();
    let client_id_out = client_id.clone();
    let room_out = room.clone();

    let glitch_out = state.network_glitch.clone();
    let send_task = tokio::spawn(async move {
        let mut pipe = GlitchOutboundPipe::reliable(glitch_out, "ws-relay");
        loop {
            let deadline = pipe.next_deadline();
            tokio::select! {
                msg = outbound.recv() => {
                    let Some(msg) = msg else { break };
                    pipe.enqueue_bytes(msg.payload);
                    while let Some(b) = pipe.pop_ready() {
                        if sink.send(Message::Binary(b)).await.is_err() {
                            pipe.clear();
                            return;
                        }
                    }
                }
                _ = async {
                    match deadline {
                        Some(at) => tokio::time::sleep_until(at).await,
                        None => std::future::pending::<()>().await,
                    }
                }, if deadline.is_some() => {
                    while let Some(b) = pipe.pop_ready() {
                        if sink.send(Message::Binary(b)).await.is_err() {
                            pipe.clear();
                            return;
                        }
                    }
                }
            }
        }
        while !pipe.is_idle() {
            if let Some(at) = pipe.next_deadline() {
                tokio::time::sleep_until(at).await;
            }
            while let Some(b) = pipe.pop_ready() {
                if sink.send(Message::Binary(b)).await.is_err() {
                    return;
                }
            }
        }
    });

    let mut inbound = GlitchInboundQueue::reliable(state.network_glitch.clone(), "ws-relay-in");
    loop {
        let deadline = inbound.next_deadline();
        tokio::select! {
            message = stream.next() => {
                let Some(Ok(message)) = message else { break };
                match message {
                    Message::Binary(payload) => inbound.accept(payload),
                    Message::Text(text) => inbound.accept(Bytes::from(text)),
                    Message::Ping(payload) => {
                        debug!(%client_id, bytes = payload.len(), "ws ping");
                        continue;
                    }
                    Message::Close(_) => break,
                    Message::Pong(_) => continue,
                }
                while let Some(payload) = inbound.pop_ready() {
                    hub.broadcast(&client_id, &room, payload).await;
                }
            }
            _ = async {
                match deadline {
                    Some(at) => tokio::time::sleep_until(at).await,
                    None => std::future::pending::<()>().await,
                }
            }, if deadline.is_some() => {
                while let Some(payload) = inbound.pop_ready() {
                    hub.broadcast(&client_id, &room, payload).await;
                }
            }
        }
    }
    while !inbound.is_idle() {
        if let Some(at) = inbound.next_deadline() {
            tokio::time::sleep_until(at).await;
        }
        while let Some(payload) = inbound.pop_ready() {
            hub.broadcast(&client_id, &room, payload).await;
        }
    }

    send_task.abort();
    hub.leave(&room_out, &client_id_out);
    info!(client_id = %client_id_out, room = %room_out, "websocket client disconnected");
}

pub async fn serve(
    addr: std::net::SocketAddr,
    hub: Hub,
    games: GameStore,
    network_glitch: NetworkGlitch,
    palette: ImagePalette,
    adaptive: AdaptiveBackground,
) -> anyhow::Result<()> {
    let app = router(HttpState {
        hub,
        games,
        network_glitch,
        palette,
        adaptive,
    });
    let listener = tokio::net::TcpListener::bind(addr).await?;
    info!(%addr, "HTTP/WebSocket + unary API listening");
    axum::serve(listener, app).await?;
    Ok(())
}

#[allow(dead_code)]
fn warn_once(err: impl std::fmt::Display) {
    warn!("websocket error: {err}");
}
