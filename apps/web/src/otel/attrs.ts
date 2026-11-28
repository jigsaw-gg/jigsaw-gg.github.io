/**
 * Canonical OTLP keys shared with `jigsaw-gg-server` — see `dev/otel-attrs.md`.
 * OpenObserve SQL: every dot becomes underscore (`jigsaw.session.id` → `jigsaw_session_id`).
 */
/** Searchable on every frontend span (Jaeger / OpenObserve). */
export const TAB_ID_ATTR = 'jigsaw.tab.id'
/** Full HEAD at bundle build; SQL column `web_commit_sha`. */
export const WEB_COMMIT_SHA_ATTR = 'web.commit_sha'
/** Hash of web build inputs at bundle time; SQL column `web_files_sha`. */
export const WEB_FILES_SHA_ATTR = 'web.files_sha'
/** Play room id (URL `/play/?id=…`; same string as server `game_id`). */
export const SESSION_ID_ATTR = 'jigsaw.session.id'
/** NanoID player id in the live room. */
export const PLAYER_ID_ATTR = 'jigsaw.player.id'
/** Live play transport while connected (`webtransport` / `websocket`). */
export const TRANSPORT_ATTR = 'jigsaw.transport'
/** Authoritative live-room elapsed ms from `ServerEnvelope.session_elapsed_ms`. */
export const SESSION_ELAPSED_MS_ATTR = 'jigsaw.session.elapsed_ms'
/** Whether the document is in a background tab (`document.visibilityState === 'hidden'`). */
export const TAB_HIDDEN_ATTR = 'jigsaw.tab.hidden'
/** Whether this window has system focus (`document.hasFocus()`). */
export const TAB_HAS_FOCUS_ATTR = 'jigsaw.tab.has_focus'
