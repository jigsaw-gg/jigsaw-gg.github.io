//! Per-packet delay for `NETWORK_GLITCH_*`. Producers are never blocked on `sleep`.
//!
//! Each payload is stamped when it is received or enqueued and released at
//! `stamp + one sampled delay`. A later packet does not wait for an earlier
//! packet's timer to finish, and the read loop must not sleep inside the
//! socket arm. Jitter can reorder two packets when the gap between them is
//! smaller than the jitter window; equal deadlines keep enqueue order.
//!
//! WebTransport datagram pipes may discard a payload. Reliable QUIC streams
//! and WebSocket pipes delay and may duplicate, and never drop.

mod pipe;
mod queue;

pub use pipe::{GlitchInboundQueue, GlitchOutboundPipe};
