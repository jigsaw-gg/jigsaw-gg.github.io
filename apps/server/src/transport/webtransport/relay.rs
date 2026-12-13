use bytes::Bytes;
use tracing::{info, warn};

use crate::glitch_egress::{GlitchInboundQueue, GlitchOutboundPipe};
use crate::hub::{Hub, TransportKind};
use crate::network_glitch::NetworkGlitch;

pub(super) async fn handle_relay_session(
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
