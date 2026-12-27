use std::sync::OnceLock;
use std::sync::atomic::{AtomicI64, Ordering};

use dashmap::DashMap;
use tracing::Span;
use uuid::Uuid;

use super::category::{Category, span_for};

static SERVER_ID: OnceLock<String> = OnceLock::new();
static GAME_SESSION_ELAPSED_MS: OnceLock<DashMap<String, AtomicI64>> = OnceLock::new();

/// Canonical keys shared with the browser client — see `dev/otel-attrs.md`.
/// Snake_case, no dots (matches OpenObserve SQL columns).
pub const SESSION_ID_ATTR: &str = "jigsaw_session_id";
pub const PLAYER_ID_ATTR: &str = "jigsaw_player_id";
/// OTLP attribute mirror of `ServerEnvelope.session_elapsed_ms`.
pub const SESSION_ELAPSED_MS_ATTR: &str = "jigsaw_session_elapsed_ms";
/// Legacy OpenObserve columns (still written alongside canonical attrs).
pub const LEGACY_GAME_ID_ATTR: &str = "game_id";
pub const LEGACY_PLAYER_ID_ATTR: &str = "player_id";

fn game_session_elapsed_ms() -> &'static DashMap<String, AtomicI64> {
    GAME_SESSION_ELAPSED_MS.get_or_init(DashMap::new)
}

/// Latest authoritative live-room clock for `game_id` (updated on every server envelope).
pub fn touch_game_session_clock(game_id: &str, elapsed_ms: i64) {
    if game_id.is_empty() {
        return;
    }
    game_session_elapsed_ms()
        .entry(game_id.to_string())
        .or_insert_with(|| AtomicI64::new(0))
        .store(elapsed_ms, Ordering::Relaxed);
}

pub fn clear_game_session_clock(game_id: &str) {
    if game_id.is_empty() {
        return;
    }
    game_session_elapsed_ms().remove(game_id);
}

fn session_elapsed_for_game(game_id: &str) -> Option<i64> {
    game_session_elapsed_ms()
        .get(game_id)
        .map(|v| v.load(Ordering::Relaxed))
}

/// Unique id for this process, created once at first use (startup).
pub fn server_id() -> &'static str {
    SERVER_ID.get_or_init(|| Uuid::new_v4().to_string())
}

/// Process bootstrap / startup spans.
pub fn bootstrap_span(name: &'static str) -> Span {
    span_for(Category::Bootstrap, || {
        tracing::info_span!(
            "otel_bootstrap",
            otel_name = name,
            category = Category::Bootstrap.as_str(),
            server_id = %server_id(),
            details_1 = "server bootstrap",
            details_2 = tracing::field::Empty,
            details_3 = tracing::field::Empty,
        )
    })
}

/// Span for a unary HTTP/gRPC RPC: always carries `server_id` + fresh `request_id`.
/// Record `game_id` later with [`record_game_id`] when known.
pub fn unary_span(rpc: &'static str) -> Span {
    span_for(Category::Networking, || {
        let request_id = Uuid::new_v4();
        tracing::info_span!(
            "rpc_unary",
            rpc,
            category = Category::Networking.as_str(),
            server_id = %server_id(),
            request_id = %request_id,
            jigsaw_session_id = tracing::field::Empty,
            jigsaw_session_elapsed_ms = tracing::field::Empty,
            game_id = tracing::field::Empty,
            details_1 = %rpc,
            details_2 = tracing::field::Empty,
            details_3 = %request_id,
        )
    })
}

/// Span for a long-lived game play session (streaming / transport).
pub fn game_session_span(rpc: &'static str, game_id: &str, player_id: &str) -> Span {
    span_for(Category::Networking, || {
        let details_2 = format!("session={game_id} player={player_id}");
        let span = tracing::info_span!(
            "rpc_game_session",
            rpc,
            category = Category::Networking.as_str(),
            server_id = %server_id(),
            jigsaw_session_id = %game_id,
            jigsaw_player_id = %player_id,
            jigsaw_session_elapsed_ms = tracing::field::Empty,
            game_id = %game_id,
            player_id = %player_id,
            details_1 = %rpc,
            details_2 = %details_2,
            details_3 = tracing::field::Empty,
        );
        record_session_elapsed_for_game(game_id);
        span
    })
}

macro_rules! otel_room_span {
    ($operation:literal, $category:expr, $details_1:expr) => {
        tracing::info_span!(
            $operation,
            category = $category.as_str(),
            server_id = %server_id(),
            jigsaw_session_id = tracing::field::Empty,
            jigsaw_player_id = tracing::field::Empty,
            jigsaw_session_elapsed_ms = tracing::field::Empty,
            game_id = tracing::field::Empty,
            player_id = tracing::field::Empty,
            details_1 = %$details_1,
            details_2 = tracing::field::Empty,
            details_3 = tracing::field::Empty,
        )
    };
}

/// Client input / envelope handling.
pub fn input_span(name: &'static str) -> Span {
    debug_assert_eq!(name, "client_envelope");
    span_for(Category::Input, || {
        let details_1 = input_details_summary(name);
        otel_room_span!("client_envelope", Category::Input, details_1)
    })
}

/// Authoritative intra-group neighbor gap. Independent of client telemetry.
pub fn board_gap_span() -> Span {
    span_for(Category::PieceLogic, super::board_gap::board_gap_span)
}

/// Piece claim / move / merge / release logic.
pub fn piece_logic_span(name: &'static str) -> Span {
    if name == "merge" {
        return span_for(Category::PieceLogic, super::merge::merge_span);
    }
    if name == "release" {
        return span_for(Category::PieceLogic, super::release::release_span);
    }
    span_for(Category::PieceLogic, || {
        let details_1 = piece_logic_details_summary(name, None);
        match name {
            "claim" => otel_room_span!("claim", Category::PieceLogic, details_1),
            "release" => otel_room_span!("release", Category::PieceLogic, details_1),
            "move_held" => otel_room_span!("move_held", Category::PieceLogic, details_1),
            "rotate" => otel_room_span!("rotate", Category::PieceLogic, details_1),
            _ => otel_room_span!("game_piece_logic", Category::PieceLogic, details_1),
        }
    })
}

fn input_details_summary(name: &str) -> String {
    match name {
        "client_envelope" => "client envelope".to_string(),
        other => other.to_string(),
    }
}

fn piece_logic_details_summary(name: &str, accepted: Option<bool>) -> String {
    match accepted {
        Some(ok) => format!("{name} accepted={ok}"),
        None => name.to_string(),
    }
}

/// Attach live-room session id (`jigsaw_session_id` + legacy `game_id`).
pub fn record_game_id(game_id: &str) {
    if !game_id.is_empty() {
        Span::current().record(SESSION_ID_ATTR, game_id);
        Span::current().record(LEGACY_GAME_ID_ATTR, game_id);
        record_session_elapsed_for_game(game_id);
        Span::current().record("details_2", format!("session={game_id}"));
    }
}

fn record_session_elapsed_for_game(game_id: &str) {
    if let Some(ms) = session_elapsed_for_game(game_id) {
        Span::current().record(SESSION_ELAPSED_MS_ATTR, ms);
    }
}

/// Attach player id (`jigsaw_player_id` + legacy `player_id`).
pub fn record_player_id(player_id: &str) {
    if !player_id.is_empty() {
        Span::current().record(PLAYER_ID_ATTR, player_id);
        Span::current().record(LEGACY_PLAYER_ID_ATTR, player_id);
    }
}

/// Session + player on the active span (`details_2`).
pub fn record_room_actor(game_id: &str, player_id: &str) {
    record_game_id(game_id);
    record_player_id(player_id);
    if !game_id.is_empty() && !player_id.is_empty() {
        Span::current().record("details_2", format!("session={game_id} player={player_id}"));
    }
}

/// `move_held` acceptance for OpenObserve table view.
pub fn record_move_held_accepted(accepted: bool) {
    Span::current().record("accepted", accepted);
    Span::current().record(
        "details_1",
        piece_logic_details_summary("move_held", Some(accepted)),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn server_id_is_stable() {
        let a = server_id();
        let b = server_id();
        assert_eq!(a, b);
        assert!(!a.is_empty());
    }
}
