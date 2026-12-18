mod game;
mod mux;
mod relay;

use std::net::SocketAddr;
use std::time::Duration;

use anyhow::Context;
use bytes::Bytes;
use tokio::sync::mpsc;
use tracing::{info, warn};
use wtransport::endpoint::IncomingSession;
use wtransport::{Connection, Endpoint, Identity, RecvStream, SendStream, ServerConfig};

use crate::game::GameStore;
use crate::game::framing::FrameReader;
use crate::glitch_egress::{GlitchInboundQueue, GlitchOutboundPipe};
use crate::hub::Hub;
use crate::network_glitch::NetworkGlitch;
use crate::proto::game::v1::{ClientEnvelope, StreamFrame};
use crate::tls::TlsMaterial;

struct GamePlay {
    games: GameStore,
    game_id: String,
    player_id: String,
    welcome: StreamFrame,
    input_rx: mpsc::UnboundedReceiver<StreamFrame>,
    world_rx: mpsc::UnboundedReceiver<StreamFrame>,
    motion_rx: mpsc::UnboundedReceiver<Bytes>,
    input_send: SendStream,
    world_send: SendStream,
    input_recv: RecvStream,
    world_recv: RecvStream,
    reader_a: FrameReader,
    reader_b: FrameReader,
    buf_a: Vec<u8>,
    buf_b: Vec<u8>,
    classified: bool,
    input_pipe: GlitchOutboundPipe,
    world_pipe: GlitchOutboundPipe,
    motion_pipe: GlitchOutboundPipe,
    inbound_stream: GlitchInboundQueue<ClientEnvelope>,
    inbound_dgram: GlitchInboundQueue<Bytes>,
    datagrams: Connection,
    conn_id: u64,
}

pub async fn serve(
    addr: SocketAddr,
    hub: Hub,
    games: GameStore,
    tls: TlsMaterial,
    public_host: String,
    network_glitch: NetworkGlitch,
) -> anyhow::Result<()> {
    let identity = Identity::load_pemfiles(&tls.cert_path, &tls.key_path)
        .await
        .context("load WebTransport TLS identity")?;

    let config = ServerConfig::builder()
        .with_bind_address(addr)
        .with_identity(identity)
        .max_idle_timeout(Some(Duration::from_secs(30)))?
        .keep_alive_interval(Some(Duration::from_secs(5)))
        .build();

    let server = Endpoint::server(config)?;
    info!(
        %addr,
        relay = format!("https://{public_host}:{}/relay", addr.port()),
        game = format!("https://{public_host}:{}/game", addr.port()),
        "WebTransport listening"
    );

    loop {
        let incoming = server.accept().await;
        let hub = hub.clone();
        let games = games.clone();
        let glitch = network_glitch.clone();
        tokio::spawn(async move {
            if let Err(err) = handle_session(incoming, hub, games, glitch).await {
                warn!(error = %err, "WebTransport session ended with error");
            }
        });
    }
}

async fn handle_session(
    incoming: IncomingSession,
    hub: Hub,
    games: GameStore,
    network_glitch: NetworkGlitch,
) -> anyhow::Result<()> {
    let request = incoming.await?;
    let path = request.path().to_string();
    info!(
        authority = %request.authority(),
        path = %path,
        "WebTransport session request"
    );

    let connection = request.accept().await?;

    if path_is_game(&path) {
        game::handle_game_session(connection, games, &path, network_glitch).await
    } else {
        relay::handle_relay_session(connection, hub, &path, network_glitch).await
    }
}

fn path_is_game(path: &str) -> bool {
    let path_only = path.split('?').next().unwrap_or(path);
    path_only == "/game" || path_only.ends_with("/game")
}
