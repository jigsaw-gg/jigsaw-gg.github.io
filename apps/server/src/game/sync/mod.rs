//! Play transports: WebSocket `/game`, WebTransport `/game`.

mod session;
mod websocket;

pub use session::{
    attach_play_session, client_envelope_from_frame, deliver_client_envelope, stream_kind,
};
pub use websocket::handle_websocket_game;
