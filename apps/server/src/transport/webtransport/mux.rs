use bytes::Bytes;
use tracing::{info, warn};

use super::GamePlay;
use super::game::ingest_motion_datagram;
use crate::game::framing::encode_frame;
use crate::game::sync::{client_envelope_from_frame, deliver_client_envelope, stream_kind};
use crate::proto::game::v1::StreamKind;

impl GamePlay {
    pub(super) async fn run(self) -> anyhow::Result<()> {
        let GamePlay {
            games,
            game_id,
            player_id,
            welcome,
            mut input_rx,
            mut world_rx,
            mut motion_rx,
            mut input_send,
            mut world_send,
            mut input_recv,
            mut world_recv,
            mut reader_a,
            mut reader_b,
            mut buf_a,
            mut buf_b,
            mut classified,
            mut input_pipe,
            mut world_pipe,
            mut motion_pipe,
            mut inbound_stream,
            mut inbound_dgram,
            datagrams,
            conn_id,
        } = self;
        let games2 = games.clone();
        let gid = game_id.clone();
        let pid = player_id.clone();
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
                    super::game::drain_stream(&mut input_pipe, &mut input_send).await;
                }
                frame = world_rx.recv() => {
                    match frame {
                        None => break,
                        Some(frame) => world_pipe.enqueue_frame(frame),
                    }
                    super::game::drain_stream(&mut world_pipe, &mut world_send).await;
                }
                _ = async {
                    match input_pipe.next_deadline() {
                        Some(at) => tokio::time::sleep_until(at).await,
                        None => std::future::pending::<()>().await,
                    }
                }, if input_pipe.next_deadline().is_some() => {
                    super::game::drain_stream(&mut input_pipe, &mut input_send).await;
                }
                _ = async {
                    match world_pipe.next_deadline() {
                        Some(at) => tokio::time::sleep_until(at).await,
                        None => std::future::pending::<()>().await,
                    }
                }, if world_pipe.next_deadline().is_some() => {
                    super::game::drain_stream(&mut world_pipe, &mut world_send).await;
                }
                bytes = motion_rx.recv() => {
                    let Some(bytes) = bytes else { break };
                    motion_pipe.enqueue_bytes(bytes);
                    super::game::drain_datagram(&mut motion_pipe, &datagrams);
                }
                _ = async {
                    match motion_pipe.next_deadline() {
                        Some(at) => tokio::time::sleep_until(at).await,
                        None => std::future::pending::<()>().await,
                    }
                }, if motion_pipe.next_deadline().is_some() => {
                    super::game::drain_datagram(&mut motion_pipe, &datagrams);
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
            room.detach(&player_id, false, conn_id).await;
        }
        info!(%game_id, %player_id, "WebTransport /game disconnected");
        Ok(())
    }
}
