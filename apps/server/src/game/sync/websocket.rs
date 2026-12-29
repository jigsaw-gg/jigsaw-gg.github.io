use axum::extract::ws::{Message, WebSocket};
use bytes::Bytes;
use futures_util::{SinkExt, StreamExt};
use tracing::{Instrument, info, warn};

use super::{attach_play_session, client_envelope_from_frame, deliver_client_envelope};
use crate::game::framing::{FrameReader, encode_frame};
use crate::game::store::GameStore;
use crate::glitch_egress::{GlitchInboundQueue, GlitchOutboundPipe};
use crate::network_glitch::NetworkGlitch;
use crate::otel;
use crate::proto::game::v1::TransportKind;

pub async fn handle_websocket_game(
    socket: WebSocket,
    store: GameStore,
    game_id: String,
    player_id: String,
    observer: bool,
    network_glitch: NetworkGlitch,
) {
    let span = otel::game_session_span("WebSocket.Play", &game_id, &player_id);
    async move {
        let (mut sink, mut stream) = socket.split();
        let (mut input_rx, mut world_rx, _motion_rx, welcome, conn_id) = match attach_play_session(
            &store,
            &game_id,
            &player_id,
            "",
            false,
            TransportKind::Websocket,
            observer,
        )
        .await
        {
            Ok(v) => v,
            Err(err) => {
                warn!(%game_id, %player_id, %err, "ws /game attach failed");
                let _ = sink.send(Message::Close(None)).await;
                return;
            }
        };

        info!(%game_id, %player_id, "websocket /game connected");
        otel::record_game_id(&game_id);

        if sink
            .send(Message::Binary(encode_frame(&welcome)))
            .await
            .is_err()
        {
            return;
        }

        let mut reader = FrameReader::new();
        let glitch_out = network_glitch.clone();
        let send_span = tracing::Span::current();
        let send_task = tokio::spawn(
            async move {
                let mut input_pipe =
                    GlitchOutboundPipe::reliable(glitch_out.clone(), "ws-game-input");
                let mut world_pipe = GlitchOutboundPipe::reliable(glitch_out, "ws-game-world");
                let mut broken = false;
                while !broken {
                    let input_deadline = input_pipe.next_deadline();
                    let world_deadline = world_pipe.next_deadline();
                    tokio::select! {
                        frame = input_rx.recv() => {
                            match frame {
                                None => break,
                                Some(frame) => input_pipe.enqueue_frame(frame),
                            }
                            while let Some(b) = input_pipe.pop_ready() {
                                if sink.send(Message::Binary(b)).await.is_err() {
                                    broken = true;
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
                                if sink.send(Message::Binary(b)).await.is_err() {
                                    broken = true;
                                    world_pipe.clear();
                                    break;
                                }
                            }
                        }
                        _ = async {
                            match input_deadline {
                                Some(at) => tokio::time::sleep_until(at).await,
                                None => std::future::pending::<()>().await,
                            }
                        }, if input_deadline.is_some() => {
                            while let Some(b) = input_pipe.pop_ready() {
                                if sink.send(Message::Binary(b)).await.is_err() {
                                    broken = true;
                                    input_pipe.clear();
                                    break;
                                }
                            }
                        }
                        _ = async {
                            match world_deadline {
                                Some(at) => tokio::time::sleep_until(at).await,
                                None => std::future::pending::<()>().await,
                            }
                        }, if world_deadline.is_some() => {
                            while let Some(b) = world_pipe.pop_ready() {
                                if sink.send(Message::Binary(b)).await.is_err() {
                                    broken = true;
                                    world_pipe.clear();
                                    break;
                                }
                            }
                        }
                    }
                }
                while !broken && (!input_pipe.is_idle() || !world_pipe.is_idle()) {
                    if let Some(at) = input_pipe.next_deadline() {
                        tokio::time::sleep_until(at).await;
                    }
                    while let Some(b) = input_pipe.pop_ready() {
                        if sink.send(Message::Binary(b)).await.is_err() {
                            broken = true;
                            input_pipe.clear();
                            break;
                        }
                    }
                    if let Some(at) = world_pipe.next_deadline() {
                        tokio::time::sleep_until(at).await;
                    }
                    while let Some(b) = world_pipe.pop_ready() {
                        if sink.send(Message::Binary(b)).await.is_err() {
                            broken = true;
                            world_pipe.clear();
                            break;
                        }
                    }
                }
            }
            .instrument(send_span),
        );

        let mut inbound = GlitchInboundQueue::reliable(network_glitch, "ws-game-in");
        loop {
            let deadline = inbound.next_deadline();
            tokio::select! {
                message = stream.next() => {
                    let Some(Ok(message)) = message else { break };
                    let payload = match message {
                        Message::Binary(b) => b,
                        Message::Text(t) => Bytes::from(t),
                        Message::Close(_) => break,
                        _ => continue,
                    };
                    reader.push(&payload);
                    loop {
                        match reader.next_frame() {
                            Ok(Some(frame)) => {
                                if let Some(env) = client_envelope_from_frame(&frame) {
                                    inbound.accept(env);
                                }
                            }
                            Ok(None) => break,
                            Err(err) => {
                                warn!(%player_id, %err, "bad StreamFrame on ws /game");
                                break;
                            }
                        }
                    }
                    while let Some(env) = inbound.pop_ready() {
                        deliver_client_envelope(&store, &game_id, &player_id, env).await;
                    }
                }
                _ = async {
                    match deadline {
                        Some(at) => tokio::time::sleep_until(at).await,
                        None => std::future::pending::<()>().await,
                    }
                }, if deadline.is_some() => {
                    while let Some(env) = inbound.pop_ready() {
                        deliver_client_envelope(&store, &game_id, &player_id, env).await;
                    }
                }
            }
        }
        while !inbound.is_idle() {
            if let Some(at) = inbound.next_deadline() {
                tokio::time::sleep_until(at).await;
            }
            while let Some(env) = inbound.pop_ready() {
                deliver_client_envelope(&store, &game_id, &player_id, env).await;
            }
        }

        send_task.abort();
        if let Some(room) = store.room(&game_id) {
            room.detach(&player_id, false, conn_id).await;
        }
        info!(%game_id, %player_id, "websocket /game disconnected");
    }
    .instrument(span)
    .await
}
