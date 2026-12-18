//! Authoritative game sync (`game.v1`).
//!
//! All play transports (WebTransport `/game`, WebSocket `/game`) share one
//! in-memory [`store::GameStore`] so independently connected clients see the
//! same definition and live room state.

pub mod framing;
mod grid;
mod motion;
mod packet_log;
mod pose_delta;
mod room;
mod rotation;
mod save;
mod scenario;
mod store;
pub mod sync;
pub mod sync_profile;
mod untangle;

pub use grid::choose_grid;
pub use store::{GameStore, StoreError};
pub use sync::handle_websocket_game;

pub mod constants {
    use std::time::Duration;

    pub const GAME_TTL: Duration = Duration::from_secs(24 * 60 * 60);
    pub const TICK_HZ: u32 = 10;
    pub const TICK_INTERVAL: Duration = Duration::from_millis(100);
    /// Relay profile: faster cursor/pose broadcast for raw last-sample sync.
    pub const RELAY_TICK_HZ: u32 = 20;
    pub const RELAY_TICK_INTERVAL: Duration = Duration::from_millis(50);
    /// Extra pose-only ticks when relay cursor/held samples change (between timer ticks).
    pub const RELAY_POSE_PUSH_MIN: Duration = Duration::from_millis(20);
    pub const HEARTBEAT_TIMEOUT: Duration = Duration::from_secs(10);
    pub const HEARTBEAT_TIMEOUT_MS: u32 = 10_000;
    pub const EMPTY_ROOM_GRACE: Duration = Duration::from_secs(60);
    pub const RESYNC_EVERY_TICKS: u64 = 50; // ~5s at 10 Hz
    /// Periodic absolute poses on the world stream (~1 Hz at 10 Hz ticks).
    pub const POSE_SNAPSHOT_EVERY_TICKS: u64 = 10;
    pub const MOTION_Q: i32 = 32;
    pub const MAX_PIECE_COUNT: u32 = 1000;
    pub const SNAP_FRACTION: f32 = 0.05;
    pub const CORRECTION_MIN_MS: f32 = 80.0;
    pub const CORRECTION_MAX_MS: f32 = 200.0;
    /// Stop vx/vy extrapolation when no `push_sample` this long (stale drift in ticks).
    pub const TRAJECTORY_IDLE_CLAMP_MS: f64 = 180.0;
    /// Broadcast parking when mover ingress is older than this (~2 client knots @ 10 Hz).
    pub const MOTION_INGRESS_STALE_MS: f64 = 220.0;
    pub const SCATTER_SALT: u32 = 81_001;
    pub const RESERVE_SALT: u32 = 81_017;
    pub const ROTATION_SALT: u32 = 90_017;
    pub const SLOT_GAP: f32 = 0.28 * 2.0;
    pub const SLOT_JITTER: f32 = 0.08;
    pub const RAY_TURN_DEG: f32 = 5.0;
    pub const RAY_ANGLE_EPS: f32 = 1e-3;
}
