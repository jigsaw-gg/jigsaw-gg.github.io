/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** BotFather bot username (no @). Prefer .env; config.json in local dev. */
  readonly VITE_TELEGRAM_BOT_USERNAME?: string
  /** BotFather Mini App short_name for t.me/<bot>/<short_name>. */
  readonly VITE_TELEGRAM_MINI_APP_SHORT_NAME?: string
  /** Human-readable Mini App title from BotFather. */
  readonly VITE_TELEGRAM_MINI_APP_TITLE?: string
  /** Game lobby HTTP base (Create/Join). */
  readonly VITE_GAME_HTTP_URL?: string
  /** Play WebTransport origin (scheme+host+port); Join paths + relay WT resolve here. */
  readonly VITE_GAME_WEBTRANSPORT_URL?: string
  /** Play WebSocket origin (scheme+host+port); Join paths + relay WS resolve here. */
  readonly VITE_GAME_WEBSOCKET_URL?: string
  /** When `1`, dev client replaces game URL hosts with the page hostname. */
  readonly VITE_DEV_REUSE_HOST_FOR_TRANSPORT?: string
  /** First 6 characters of the commit planted by the Pages build. */
  readonly VITE_BUILD_COMMIT: string
  /** `git log -1` text planted beside the short commit. */
  readonly VITE_BUILD_COMMIT_LOG: string
  /** Semicolon-separated categories, or empty/`all` for every category. */
  readonly VITE_OTEL_ENABLED_FOR?: string
  /** `repaired` | `relay` — match server `WORLD_SYNC_PROFILE` / Welcome.sync_profile. */
  readonly VITE_WORLD_SYNC_PROFILE?: string
}

declare module 'virtual:web-build-meta' {
  /** Full HEAD at bundle / dev reload (OTEL `web.commit_sha`). */
  export const WEB_COMMIT_SHA: string
  /** Tracked working-tree digest (OTEL `web.files_sha`). */
  export const WEB_FILES_SHA: string
}
