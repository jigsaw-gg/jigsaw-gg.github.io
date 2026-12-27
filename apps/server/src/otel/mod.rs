//! Optional OpenObserve / OTLP HTTP tracing (gated by `OTEL_EXPORTER_OTLP_HTTP_ENDPOINT`).
//!
//! Category reporting is controlled by `OTEL_ENABLED_FOR` (semicolon-separated allowlist),
//! e.g. `bootstrap;networking;piece-logic;input`.
//!
//! Call sites always create spans via these helpers — never branch on enablement.
//! Disabled categories return [`Span::none()`] so filtering stays in this module.
//!
//! - Env unset → all categories enabled
//! - Env set (possibly empty) → only listed categories

mod board_gap;
mod category;
mod export;
mod merge;
mod proxy;
mod release;
mod spans;

pub use board_gap::{BoardGap, record_board_gap};
pub use export::init_tracing;
pub use merge::{MergeGeometry, record_merge_geometry};
pub use proxy::forward_client_otlp;
pub use release::{ReleasePoses, record_release_poses};
pub use spans::{
    board_gap_span, clear_game_session_clock, game_session_span, input_span, piece_logic_span,
    record_game_id, record_move_held_accepted, record_room_actor, server_id,
    touch_game_session_clock, unary_span,
};
