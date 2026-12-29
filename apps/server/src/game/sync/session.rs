use std::sync::atomic::{AtomicU64, Ordering};

use bytes::Bytes;
use tokio::sync::mpsc;

use crate::game::room::PlayerOut;
use crate::game::store::GameStore;
use crate::proto::game::v1::{
    ClientEnvelope, StreamFrame, StreamKind, TransportKind, stream_frame,
};

/// Shared attach path used by WebSocket and WebTransport play handlers.
pub async fn attach_play_session(
    store: &GameStore,
    game_id: &str,
    player_id: &str,
    display_name: &str,
    dual_bidi: bool,
    transport: TransportKind,
    observer: bool,
) -> Result<
    (
        mpsc::UnboundedReceiver<StreamFrame>,
        mpsc::UnboundedReceiver<StreamFrame>,
        Option<mpsc::UnboundedReceiver<Bytes>>,
        StreamFrame,
        u64,
    ),
    String,
> {
    static NEXT_CONN_ID: AtomicU64 = AtomicU64::new(1);
    let conn_id = NEXT_CONN_ID.fetch_add(1, Ordering::Relaxed);
    let (input_tx, input_rx) = mpsc::unbounded_channel();
    let (world_tx, world_rx) = mpsc::unbounded_channel();
    let (motion_tx, motion_rx) = if transport == TransportKind::Webtransport {
        let (tx, rx) = mpsc::unbounded_channel();
        (Some(tx), Some(rx))
    } else {
        (None, None)
    };
    let out = PlayerOut {
        conn_id,
        input_tx,
        world_tx,
        motion_tx,
        dual_bidi,
        transport,
    };
    if transport == TransportKind::Webtransport
        && let Some(room) = store.room(game_id)
    {
        let st = room.state.lock().await;
        if st.refuse_webtransport {
            return Err("webtransport refused".into());
        }
    }
    let attached = if observer {
        store.attach_observer(game_id, player_id, out).await
    } else {
        store
            .attach_player(game_id, player_id, display_name, out)
            .await
    };
    let (_, _, welcome) = attached.map_err(|e| e.message())?;
    Ok((input_rx, world_rx, motion_rx, welcome, conn_id))
}

pub async fn deliver_client_envelope(
    store: &GameStore,
    game_id: &str,
    player_id: &str,
    env: ClientEnvelope,
) {
    store.touch_activity(game_id);
    if let Some(room) = store.room(game_id) {
        room.push_input(player_id, env).await;
    }
}

pub fn client_envelope_from_frame(frame: &StreamFrame) -> Option<ClientEnvelope> {
    match &frame.body {
        Some(stream_frame::Body::Client(env)) => Some(env.clone()),
        _ => None,
    }
}

pub fn stream_kind(frame: &StreamFrame) -> StreamKind {
    StreamKind::try_from(frame.stream).unwrap_or(StreamKind::Unspecified)
}
