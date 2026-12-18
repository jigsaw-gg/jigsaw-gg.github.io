/** Shared constants and pure helpers. See `dev/architecture.md`. */
export {
  CROCKFORD_BASE32_ALPHABET,
  CROCKFORD_BASE32_ID,
  CROCKFORD_BASE32_ID_LENGTH,
  createCrockfordBase32Id,
  createUlidLikeId,
  ULID_LIKE,
  ULID_LIKE_LENGTH,
} from './id.ts'
export {
  GAME_HTTP_BASE,
  GAME_WEBSOCKET_BASE,
  GAME_WEBTRANSPORT_BASE,
  HEARTBEAT_INTERVAL_MS,
  MEMBER_EVERY,
  WT_CONNECT_TIMEOUT_MS,
  resolvePlayUrl,
} from './config.ts'
export type { PuzzleSetup } from './puzzleSetup.ts'
export {
  MAX_PIECE_COUNT,
  MIN_PIECE_COUNT,
  PIECE_COUNT_SLIDER_MAX,
  PIECE_COUNT_SLIDER_MIN,
} from './puzzleSetup.ts'
export {
  isWebTransportEnabled,
  setWebTransportEnabled,
  subscribeWebTransportEnabled,
} from './transportPrefs.ts'
export {
  DEV_MODE_UNLOCK_GAP_MS,
  DEV_MODE_UNLOCK_SEQUENCE,
  advanceDevModeUnlock,
  disableConditionalDevMode,
  enableConditionalDevMode,
  isConditionalDevMode,
  isDevModeEnabled,
  subscribeDevMode,
} from './devMode.ts'
