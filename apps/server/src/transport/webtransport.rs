use crate::game::GameStore;
use crate::game::framing::{FrameReader, encode_frame};
use crate::game::sync::{
    attach_play_session, client_envelope_from_frame, deliver_client_envelope, stream_kind,
};
use crate::glitch_egress::{GlitchInboundQueue, GlitchOutboundPipe};
use crate::hub::{Hub, TransportKind};
use crate::network_glitch::NetworkGlitch;
use crate::otel;
use crate::proto::game::v1::{
    ClientEnvelope, MotionDatagram, StreamKind, TransportKind as GameTransportKind,
    client_envelope, motion_datagram,
};
use crate::tls::TlsMaterial;
use anyhow::Context;
use bytes::Bytes;
use prost::Message;
use std::net::SocketAddr;
use std::time::Duration;
use tracing::{Instrument, info, warn};
use wtransport::endpoint::IncomingSession;
use wtransport::{Endpoint, Identity, ServerConfig};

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
        handle_game_session(connection, games, &path, network_glitch).await
    } else {
        handle_relay_session(connection, hub, &path, network_glitch).await
    }
}

fn path_is_game(path: &str) -> bool {
    let path_only = path.split('?').next().unwrap_or(path);
    path_only == "/game" || path_only.ends_with("/game")
}

async fn handle_game_session(
    connection: wtransport::Connection,
    games: GameStore,
    path: &str,
    network_glitch: NetworkGlitch,
) -> anyhow::Result<()> {
    let (game_id, player_id) = parse_game_query(path);
    if game_id.is_empty() || player_id.is_empty() {
        anyhow::bail!("/game requires game_id and player_id query params");
    }

    let span = otel::game_session_span("WebTransport.Play", &game_id, &player_id);
    async move {
        let (mut input_rx, mut world_rx, motion_rx, welcome) = attach_play_session(
            &games,
            &game_id,
            &player_id,
            "",
            true,
            GameTransportKind::Webtransport,
        )
        .await
        .map_err(|e| anyhow::anyhow!(e))?;

        otel::record_game_id(&game_id);
        info!(%game_id, %player_id, "WebTransport /game connected — waiting for input+world streams");

        // Expect two bidirectional streams; role from first frame StreamKind (or order).
        let (send_a, recv_a) = connection.accept_bi().await?;
        let (send_b, recv_b) = connection.accept_bi().await?;

        let mut reader_a = FrameReader::new();
        let mut reader_b = FrameReader::new();
        let mut buf_a = vec![0u8; 65_536];
        let mut buf_b = vec![0u8; 65_536];

        // Classify streams: peek first frame on each (non-blocking race with timeout).
        // Until classified, buffer; default: first accepted = input, second = world.
        let mut input_send = send_a;
        let mut world_send = send_b;
        let mut input_recv = recv_a;
        let mut world_recv = recv_b;
        let mut classified = false;

        // Send Welcome on world immediately once we know world_send.
        // We'll re-send after classification if swapped.
        let _ = world_send.write_all(encode_frame(&welcome).as_ref()).await;

        let games2 = games.clone();
        let gid = game_id.clone();
        let pid = player_id.clone();
        let glitch_in = network_glitch.clone();
        let glitch_out = network_glitch;
        let mut input_pipe = GlitchOutboundPipe::reliable(glitch_out.clone(), "wt-game-input");
        let mut world_pipe = GlitchOutboundPipe::reliable(glitch_out.clone(), "wt-game-world");
        let mut motion_pipe = GlitchOutboundPipe::lossy(glitch_out, "wt-game-motion");
        let mut inbound_stream: GlitchInboundQueue<ClientEnvelope> =
            GlitchInboundQueue::reliable(glitch_in.clone(), "wt-game-stream");
        let mut inbound_dgram: GlitchInboundQueue<Bytes> =
            GlitchInboundQueue::lossy(glitch_in, "wt-game-datagram");
        let mut motion_rx = motion_rx.unwrap_or_else(|| {
            let (_tx, rx) = tokio::sync::mpsc::unbounded_channel();
            rx
        });
        let datagrams = connection.clone();

        loop {
            tokio::select! {
                result = input_recv.read(&mut buf_a) => {
                    match result {
                        Ok(Some(n)) => {
                            reader_a.push(&buf_a[..n]);
                            while let Ok(Some(frame)) = reader_a.next_frame() {
                                if !classified {
                                    if stream_kind(&frame) == StreamKind::World {
                                        // Mis-ordered: swap roles.
                                        std::mem::swap(&mut input_send, &mut world_send);
                                        // Re-send welcome on corrected world.
                                        let _ = world_send
                                            .write_all(encode_frame(&welcome).as_ref())
                                            .await;
                                    }
                                    classified = true;
                                }
                                if let Some(env) = client_envelope_from_frame(&frame) {
                                    inbound_stream.accept(env);
                                }
                            }
                            while let Some(env) = inbound_stream.pop_ready() {
                                deliver_client_envelope(&games2, &gid, &pid, env).await;
                            }
                        }
                        Ok(None) | Err(_) => break,
                    }
                }
                result = world_recv.read(&mut buf_b) => {
                    match result {
                        Ok(Some(n)) => {
                            reader_b.push(&buf_b[..n]);
                            while let Ok(Some(frame)) = reader_b.next_frame() {
                                if !classified {
                                    if stream_kind(&frame) == StreamKind::Input {
                                        std::mem::swap(&mut input_send, &mut world_send);
                                        let _ = world_send
                                            .write_all(encode_frame(&welcome).as_ref())
                                            .await;
                                    }
                                    classified = true;
                                }
                                // World uplink: Resync / Pace only.
                                if let Some(env) = client_envelope_from_frame(&frame) {
                                    inbound_stream.accept(env);
                                }
                            }
                            while let Some(env) = inbound_stream.pop_ready() {
                                deliver_client_envelope(&games2, &gid, &pid, env).await;
                            }
                        }
                        Ok(None) | Err(_) => break,
                    }
                }
                frame = input_rx.recv() => {
                    match frame {
                        None => break,
                        Some(frame) => input_pipe.enqueue_frame(frame),
                    }
                    while let Some(b) = input_pipe.pop_ready() {
                        if input_send.write_all(b.as_ref()).await.is_err() {
                            input_pipe.clear();
                            break;
                        }
                    }
                }
                frame = world_rx.recv() => {
                    match frame {
                        None => break,
                        Some(frame) => world_pipe.enqueue_frame(frame),
                    }
                    while let Some(b) = world_pipe.pop_ready() {
                        if world_send.write_all(b.as_ref()).await.is_err() {
                            world_pipe.clear();
                            break;
                        }
                    }
                }
                _ = async {
                    match input_pipe.next_deadline() {
                        Some(at) => tokio::time::sleep_until(at).await,
                        None => std::future::pending::<()>().await,
                    }
                }, if input_pipe.next_deadline().is_some() => {
                    while let Some(b) = input_pipe.pop_ready() {
                        if input_send.write_all(b.as_ref()).await.is_err() {
                            input_pipe.clear();
                            break;
                        }
                    }
                }
                _ = async {
                    match world_pipe.next_deadline() {
                        Some(at) => tokio::time::sleep_until(at).await,
                        None => std::future::pending::<()>().await,
                    }
                }, if world_pipe.next_deadline().is_some() => {
                    while let Some(b) = world_pipe.pop_ready() {
                        if world_send.write_all(b.as_ref()).await.is_err() {
                            world_pipe.clear();
                            break;
                        }
                    }
                }
                bytes = motion_rx.recv() => {
                    let Some(bytes) = bytes else { break };
                    motion_pipe.enqueue_bytes(bytes);
                    while let Some(b) = motion_pipe.pop_ready() {
                        if datagrams.send_datagram(b.as_ref()).is_err() {
                            motion_pipe.clear();
                            break;
                        }
                    }
                }
                _ = async {
                    match motion_pipe.next_deadline() {
                        Some(at) => tokio::time::sleep_until(at).await,
                        None => std::future::pending::<()>().await,
                    }
                }, if motion_pipe.next_deadline().is_some() => {
                    while let Some(b) = motion_pipe.pop_ready() {
                        if datagrams.send_datagram(b.as_ref()).is_err() {
                            motion_pipe.clear();
                            break;
                        }
                    }
                }
                _ = async {
                    match inbound_stream.next_deadline() {
                        Some(at) => tokio::time::sleep_until(at).await,
                        None => std::future::pending::<()>().await,
                    }
                }, if inbound_stream.next_deadline().is_some() => {
                    while let Some(env) = inbound_stream.pop_ready() {
                        deliver_client_envelope(&games2, &gid, &pid, env).await;
                    }
                }
                _ = async {
                    match inbound_dgram.next_deadline() {
                        Some(at) => tokio::time::sleep_until(at).await,
                        None => std::future::pending::<()>().await,
                    }
                }, if inbound_dgram.next_deadline().is_some() => {
                    while let Some(bytes) = inbound_dgram.pop_ready() {
                        ingest_motion_datagram(&games2, &gid, &pid, bytes.as_ref()).await;
                    }
                }
                result = datagrams.receive_datagram() => {
                    match result {
                        Ok(dgram) => {
                            inbound_dgram.accept(Bytes::copy_from_slice(dgram.as_ref()));
                            while let Some(bytes) = inbound_dgram.pop_ready() {
                                ingest_motion_datagram(&games2, &gid, &pid, bytes.as_ref()).await;
                            }
                        }
                        Err(err) => {
                            warn!(%player_id, error = %err, "play datagram receive failed");
                            break;
                        }
                    }
                }
            }
        }

        while !inbound_stream.is_idle() || !inbound_dgram.is_idle() {
            if let Some(at) = inbound_stream.next_deadline() {
                tokio::time::sleep_until(at).await;
            }
            while let Some(env) = inbound_stream.pop_ready() {
                deliver_client_envelope(&games2, &gid, &pid, env).await;
            }
            if let Some(at) = inbound_dgram.next_deadline() {
                tokio::time::sleep_until(at).await;
            }
            while let Some(bytes) = inbound_dgram.pop_ready() {
                ingest_motion_datagram(&games2, &gid, &pid, bytes.as_ref()).await;
            }
        }

        if let Some(room) = games.room(&game_id) {
            room.detach(&player_id, false).await;
        }
        info!(%game_id, %player_id, "WebTransport /game disconnected");
        Ok(())
    }
    .instrument(span)
    .await
}

async fn ingest_motion_datagram(games: &GameStore, game_id: &str, player_id: &str, bytes: &[u8]) {
    let Ok(datagram) = MotionDatagram::decode(bytes) else {
        warn!(%player_id, "bad MotionDatagram");
        return;
    };
    let Some(motion_datagram::Body::Client(env)) = datagram.body else {
        return;
    };
    let motion = matches!(
        env.body,
        Some(client_envelope::Body::Cursor(_)) | Some(client_envelope::Body::MoveHeld(_))
    );
    if !motion {
        return;
    }
    games.touch_activity(game_id);
    if let Some(room) = games.room(game_id) {
        room.push_input(player_id, env).await;
    }
}

async fn handle_relay_session(
    connection: wtransport::Connection,
    hub: Hub,
    path: &str,
    network_glitch: NetworkGlitch,
) -> anyhow::Result<()> {
    let (room, client_hint) = parse_path_query(path, hub.default_room());
    let (client_id, room, mut outbound) = hub.join(room, client_hint, TransportKind::WebTransport);

    info!(%client_id, %room, "WebTransport relay client connected");

    let conn_send = connection.clone();
    let client_id_out = client_id.clone();
    let room_out = room.clone();
    let _send_client_id = client_id.clone();
    let glitch_out = network_glitch.clone();
    let send_task = tokio::spawn(async move {
        let mut pipe = GlitchOutboundPipe::lossy(glitch_out, "wt-relay");
        loop {
            let deadline = pipe.next_deadline();
            tokio::select! {
                msg = outbound.recv() => {
                    let Some(msg) = msg else { break };
                    pipe.enqueue_bytes(msg.payload);
                    while let Some(b) = pipe.pop_ready() {
                        if conn_send.send_datagram(b.as_ref()).is_err() {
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
                        if conn_send.send_datagram(b.as_ref()).is_err() {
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
                if conn_send.send_datagram(b.as_ref()).is_err() {
                    return;
                }
            }
        }
    });

    let mut buffer = vec![0u8; hub.max_payload_bytes()].into_boxed_slice();
    let mut inbound_dgram: GlitchInboundQueue<Bytes> =
        GlitchInboundQueue::lossy(network_glitch.clone(), "wt-relay-datagram");
    let mut inbound_stream: GlitchInboundQueue<Bytes> =
        GlitchInboundQueue::reliable(network_glitch, "wt-relay-stream");

    loop {
        let dgram_deadline = inbound_dgram.next_deadline();
        let stream_deadline = inbound_stream.next_deadline();
        tokio::select! {
            result = connection.receive_datagram() => {
                match result {
                    Ok(dgram) => {
                        inbound_dgram.accept(Bytes::copy_from_slice(&dgram));
                        relay_release(&hub, &client_id, &room, &mut inbound_dgram).await;
                    }
                    Err(err) => {
                        warn!(%client_id, error = %err, "datagram receive failed");
                        break;
                    }
                }
            }
            result = connection.accept_bi() => {
                match result {
                    Ok((mut send, mut recv)) => {
                        match recv.read(&mut buffer).await {
                            Ok(Some(n)) => {
                                inbound_stream.accept(Bytes::copy_from_slice(&buffer[..n]));
                                let _ = send.write_all(b"ok").await;
                                relay_release(&hub, &client_id, &room, &mut inbound_stream).await;
                            }
                            Ok(None) => {}
                            Err(err) => {
                                warn!(%client_id, error = %err, "bi stream read failed");
                                break;
                            }
                        }
                    }
                    Err(err) => {
                        warn!(%client_id, error = %err, "accept_bi failed");
                        break;
                    }
                }
            }
            result = connection.accept_uni() => {
                match result {
                    Ok(mut recv) => {
                        match recv.read(&mut buffer).await {
                            Ok(Some(n)) => {
                                inbound_stream.accept(Bytes::copy_from_slice(&buffer[..n]));
                                relay_release(&hub, &client_id, &room, &mut inbound_stream).await;
                            }
                            Ok(None) => {}
                            Err(err) => {
                                warn!(%client_id, error = %err, "uni stream read failed");
                                break;
                            }
                        }
                    }
                    Err(err) => {
                        warn!(%client_id, error = %err, "accept_uni failed");
                        break;
                    }
                }
            }
            _ = async {
                match dgram_deadline {
                    Some(at) => tokio::time::sleep_until(at).await,
                    None => std::future::pending::<()>().await,
                }
            }, if dgram_deadline.is_some() => {
                relay_release(&hub, &client_id, &room, &mut inbound_dgram).await;
            }
            _ = async {
                match stream_deadline {
                    Some(at) => tokio::time::sleep_until(at).await,
                    None => std::future::pending::<()>().await,
                }
            }, if stream_deadline.is_some() => {
                relay_release(&hub, &client_id, &room, &mut inbound_stream).await;
            }
        }
    }

    while !inbound_dgram.is_idle() || !inbound_stream.is_idle() {
        if let Some(at) = inbound_dgram.next_deadline() {
            tokio::time::sleep_until(at).await;
        }
        relay_release(&hub, &client_id, &room, &mut inbound_dgram).await;
        if let Some(at) = inbound_stream.next_deadline() {
            tokio::time::sleep_until(at).await;
        }
        relay_release(&hub, &client_id, &room, &mut inbound_stream).await;
    }

    send_task.abort();
    hub.leave(&room_out, &client_id_out);
    info!(client_id = %client_id_out, room = %room_out, "WebTransport relay client disconnected");
    Ok(())
}

async fn relay_release(
    hub: &Hub,
    client_id: &str,
    room: &str,
    inbound: &mut GlitchInboundQueue<Bytes>,
) {
    while let Some(payload) = inbound.pop_ready() {
        hub.broadcast(client_id, room, payload).await;
    }
}

fn parse_path_query(path: &str, default_room: &str) -> (String, Option<String>) {
    let mut room = default_room.to_string();
    let mut client_id = None;

    if let Some((_, query)) = path.split_once('?') {
        for pair in query.split('&') {
            if let Some((k, v)) = pair.split_once('=') {
                match k {
                    "room" if !v.is_empty() => room = v.to_string(),
                    "client_id" if !v.is_empty() => client_id = Some(v.to_string()),
                    _ => {}
                }
            }
        }
    }

    (room, client_id)
}

fn parse_game_query(path: &str) -> (String, String) {
    let mut game_id = String::new();
    let mut player_id = String::new();
    if let Some((_, query)) = path.split_once('?') {
        for pair in query.split('&') {
            if let Some((k, v)) = pair.split_once('=') {
                match k {
                    "game_id" if !v.is_empty() => game_id = v.to_string(),
                    "player_id" if !v.is_empty() => player_id = v.to_string(),
                    _ => {}
                }
            }
        }
    }
    (game_id, player_id)
}
