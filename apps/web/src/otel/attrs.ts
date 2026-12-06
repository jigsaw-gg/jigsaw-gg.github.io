/**
 * Canonical OTLP keys shared with `jigsaw-gg-server` — see `dev/otel-attrs.md`.
 * Snake_case, no dots (matches OpenObserve SQL columns).
 */
/** Searchable on every frontend span (Jaeger / OpenObserve). */
export const TAB_ID_ATTR = 'jigsaw_tab_id'
/** Full HEAD at bundle build. */
export const WEB_COMMIT_SHA_ATTR = 'web_commit_sha'
/** Hash of web build inputs at bundle time. */
export const WEB_FILES_SHA_ATTR = 'web_files_sha'
/** Play room id (URL `/play/?id=…`; same string as server `game_id`). */
export const SESSION_ID_ATTR = 'jigsaw_session_id'
/** Crockford Base32 player id in the live room (legacy NanoIDs still accepted). */
export const PLAYER_ID_ATTR = 'jigsaw_player_id'
/** Live play transport while connected (`webtransport` / `websocket`). */
export const TRANSPORT_ATTR = 'jigsaw_transport'
/** OTEL category filter token on each span. */
export const OTEL_CATEGORY_ATTR = 'jigsaw_otel_category'
/** Authoritative live-room elapsed ms from `ServerEnvelope.session_elapsed_ms`. */
export const SESSION_ELAPSED_MS_ATTR = 'jigsaw_session_elapsed_ms'
/** Whether the document is in a background tab (`document.visibilityState === 'hidden'`). */
export const TAB_HIDDEN_ATTR = 'jigsaw_tab_hidden'
/** Whether this window has system focus (`document.hasFocus()`). */
export const TAB_HAS_FOCUS_ATTR = 'jigsaw_tab_has_focus'
/** `document.visibilityState` on span creation. */
export const TAB_VISIBILITY_STATE_ATTR = 'jigsaw_tab_visibility_state'
