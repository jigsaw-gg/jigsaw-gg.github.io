export const WORLD_TICK_STALE_MS = 220
export const WORLD_TICK_STALE_HIDDEN_MS = 2000
export const RESYNC_COOLDOWN_MS = 500
/** World stream silent this long: dial again. Welcome carries the current vote. */
export const WORLD_STREAM_RECONNECT_MS = 1500
/** No live world traffic this long: stall banner + sticky WebSocket fallback. */
export const WORLD_LINK_STALL_MS = 2000
export const RECONNECT_COOLDOWN_MS = 3000
export const WIRE_DRIFT_OTEL_MIN_MS = 200
export const WIRE_JUMP_OTEL_MIN_MS = 250
export const RELAY_LAG_AT_TICK_MS = 50
export const CURSOR_OTEL_MIN_MS = 50
export const PIECE_SETTLE_OTEL_MIN_MS = 16
export const PIECE_POSE_JUMP_MIN_PX = 2.5
export const CURSOR_STUCK_GAP_PX = 96
export const CURSOR_STUCK_MIN_MS = 450
export const GLUE_BREAK_MIN_PX = 24
export const GLUE_BREAK_OTEL_MIN_MS = 400
