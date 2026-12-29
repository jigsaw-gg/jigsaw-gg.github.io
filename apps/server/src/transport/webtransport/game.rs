use bytes::Bytes;
use tracing::{Instrument, info, warn};
use wtransport::SendStream;

use crate::game::GameStore;
use crate::game::framing::{FrameReader, encode_frame};
use crate::game::sync::attach_play_session;
use crate::glitch_egress::{GlitchInboundQueue, GlitchOutboundPipe};
use crate::network_glitch::NetworkGlitch;
use crate::otel;
use crate::proto::game::v1::{
    ClientEnvelope, MotionDatagram, TransportKind as GameTransportKind, client_envelope,
    motion_datagram,
};
use prost::Message;

pub(super) async fn handle_game_session(
    connection: wtransport::Connection,
    games: GameStore,
    path: &str,
    network_glitch: NetworkGlitch,
) -> anyhow::Result<()> {
    let (game_id, player_id, observer) = parse_game_query(path);
    if game_id.is_empty() || player_id.is_empty() {
        anyhow::bail!("/game requires game_id and player_id query params");
    }

    let span = otel::game_session_span("WebTransport.Play", &game_id, &player_id);
    async move {
        let (input_rx, world_rx, motion_rx, welcome, conn_id) = attach_play_session(
            &games,
            &game_id,
            &player_id,
            "",
            true,
            GameTransportKind::Webtransport,
            observer,
        )
        .await
        .map_err(|e| anyhow::anyhow!(e))?;

        otel::record_game_id(&game_id);
        info!(%game_id, %player_id, "WebTransport /game connected — waiting for input+world streams");

        // Expect two bidirectional streams; role from first frame StreamKind (or order).
        let (send_a, recv_a) = connection.accept_bi().await?;
        let (send_b, recv_b) = connection.accept_bi().await?;

        let reader_a = FrameReader::new();
        let reader_b = FrameReader::new();
        let buf_a = vec![0u8; 65_536];
        let buf_b = vec![0u8; 65_536];

        // Classify streams: peek first frame on each (non-blocking race with timeout).
        // Until classified, buffer; default: first accepted = input, second = world.
        let input_send = send_a;
        let mut world_send = send_b;
        let input_recv = recv_a;
        let world_recv = recv_b;
        let classified = false;

        // Send Welcome on world immediately once we know world_send.
        // We'll re-send after classification if swapped.
        let _ = world_send.write_all(encode_frame(&welcome).as_ref()).await;

        let glitch_in = network_glitch.clone();
        let glitch_out = network_glitch;
        let input_pipe = GlitchOutboundPipe::reliable(glitch_out.clone(), "wt-game-input");
        let world_pipe = GlitchOutboundPipe::reliable(glitch_out.clone(), "wt-game-world");
        let motion_pipe = GlitchOutboundPipe::lossy(glitch_out, "wt-game-motion");
        let inbound_stream: GlitchInboundQueue<ClientEnvelope> =
            GlitchInboundQueue::reliable(glitch_in.clone(), "wt-game-stream");
        let inbound_dgram: GlitchInboundQueue<Bytes> =
            GlitchInboundQueue::lossy(glitch_in, "wt-game-datagram");
        let motion_rx = motion_rx.unwrap_or_else(|| {
            let (_tx, rx) = tokio::sync::mpsc::unbounded_channel();
            rx
        });
        let datagrams = connection.clone();

        let play = super::GamePlay {
            games,
            game_id,
            player_id,
            welcome,
            input_rx,
            world_rx,
            motion_rx,
            input_send,
            world_send,
            input_recv,
            world_recv,
            reader_a,
            reader_b,
            buf_a,
            buf_b,
            classified,
            input_pipe,
            world_pipe,
            motion_pipe,
            inbound_stream,
            inbound_dgram,
            datagrams,
            conn_id,
        };
        play.run().await
    }
    .instrument(span)
    .await
}

pub(super) async fn drain_stream(pipe: &mut GlitchOutboundPipe, send: &mut SendStream) {
    while let Some(b) = pipe.pop_ready() {
        if send.write_all(b.as_ref()).await.is_err() {
            pipe.clear();
            return;
        }
    }
}

pub(super) fn drain_datagram(pipe: &mut GlitchOutboundPipe, datagrams: &wtransport::Connection) {
    while let Some(b) = pipe.pop_ready() {
        if datagrams.send_datagram(b.as_ref()).is_err() {
            pipe.clear();
            return;
        }
    }
}

pub(super) async fn ingest_motion_datagram(
    games: &GameStore,
    game_id: &str,
    player_id: &str,
    bytes: &[u8],
) {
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

fn parse_game_query(path: &str) -> (String, String, bool) {
    let mut game_id = String::new();
    let mut player_id = String::new();
    let mut observer = false;
    if let Some((_, query)) = path.split_once('?') {
        for pair in query.split('&') {
            if let Some((k, v)) = pair.split_once('=') {
                match k {
                    "game_id" if !v.is_empty() => game_id = v.to_string(),
                    "player_id" if !v.is_empty() => player_id = v.to_string(),
                    "observer" => observer = v == "1" || v.eq_ignore_ascii_case("true"),
                    _ => {}
                }
            }
        }
    }
    (game_id, player_id, observer)
}
