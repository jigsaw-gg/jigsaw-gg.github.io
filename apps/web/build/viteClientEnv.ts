import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadEnv } from 'vite'

/**
 * Short commit and `git log -1` text. The Pages workflow plants
 * BUILD_COMMIT (first 6 characters of GITHUB_SHA) and BUILD_COMMIT_LOG.
 * A local build reads git when those are absent.
 */
export function resolveBuildInfo(): { commit: string; log: string } {
  const planted = (process.env.BUILD_COMMIT ?? '').trim()
  if (planted) {
    return {
      commit: planted.slice(0, 6),
      log: (process.env.BUILD_COMMIT_LOG ?? '').trim(),
    }
  }
  try {
    const full = execFileSync('git', ['rev-parse', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    const log = execFileSync('git', ['--no-pager', 'log', '-1', '--no-color'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    return { commit: full.slice(0, 6), log }
  } catch {
    return { commit: '', log: '' }
  }
}

export type OtelEnv = {
  endpoint: string
  username: string
  password: string
  organization: string
  enabledFor: string
}

/**
 * Browser OTLP (OpenObserve). Never inlined for production / GitHub Pages —
 * credentials and the exporter stay out of the published bundle.
 * Locally, `.env` may use bare `OTEL_*` or `VITE_OTEL_*` names.
 */
export function resolveOtel(mode: string, repoRoot: string): OtelEnv {
  if (mode === 'production') {
    return {
      endpoint: '',
      username: '',
      password: '',
      organization: '',
      enabledFor: '',
    }
  }
  const fileEnv = loadEnv(mode, repoRoot, '')
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const fromProcess = process.env[key]
      if (typeof fromProcess === 'string' && fromProcess.trim()) {
        return fromProcess.trim()
      }
      const fromFile = fileEnv[key]
      if (typeof fromFile === 'string' && fromFile.trim()) {
        return fromFile.trim()
      }
    }
    return ''
  }
  return {
    endpoint: pick(
      'VITE_OTEL_EXPORTER_OTLP_HTTP_ENDPOINT',
      'OTEL_EXPORTER_OTLP_HTTP_ENDPOINT',
    ),
    username: pick(
      'VITE_OTEL_OTEL_EXPORTER_OTLP_USERNAME',
      'OTEL_OTEL_EXPORTER_OTLP_USERNAME',
    ),
    password: pick(
      'VITE_OTEL_OTEL_EXPORTER_OTLP_PASSWORD',
      'OTEL_OTEL_EXPORTER_OTLP_PASSWORD',
    ),
    organization: pick(
      'VITE_OTEL_OTEL_EXPORTER_OTLP_ORGANIZATION',
      'OTEL_OTEL_EXPORTER_OTLP_ORGANIZATION',
    ),
    enabledFor: pick('VITE_OTEL_ENABLED_FOR', 'OTEL_ENABLED_FOR'),
  }
}

type LocalConfig = {
  telegram_bot_username?: string
  telegram_mini_app_short_name?: string
  telegram_mini_app_title?: string
  /** `repaired` | `relay` — must match server `WORLD_SYNC_PROFILE`. */
  world_sync_profile?: string
}

function readLocalConfig(repoRoot: string): LocalConfig {
  try {
    return JSON.parse(
      readFileSync(resolve(repoRoot, 'config.json'), 'utf8'),
    ) as LocalConfig
  } catch {
    return {}
  }
}

/**
 * BotFather Mini App identity for deep links.
 *
 * TODO(env): prefer `.env` / CI (`VITE_TELEGRAM_*` or `TELEGRAM_*`). Local
 * `config.json` overrides for worktree/dev. Hardcoded defaults match the
 * published bot until env is wired in the Pages workflow.
 */
export function resolveTelegramIdentity(
  mode: string,
  repoRoot: string,
): { bot: string; app: string; title: string } {
  const fileEnv = loadEnv(mode, repoRoot, '')
  const local = readLocalConfig(repoRoot)
  const bot = (
    process.env.VITE_TELEGRAM_BOT_USERNAME ||
    process.env.TELEGRAM_BOT_USERNAME ||
    fileEnv.VITE_TELEGRAM_BOT_USERNAME ||
    fileEnv.TELEGRAM_BOT_USERNAME ||
    local.telegram_bot_username ||
    'Jigsaw_GG_Bot'
  ).trim()
  const app = (
    process.env.VITE_TELEGRAM_MINI_APP_SHORT_NAME ||
    process.env.TELEGRAM_MINI_APP_SHORT_NAME ||
    fileEnv.VITE_TELEGRAM_MINI_APP_SHORT_NAME ||
    fileEnv.TELEGRAM_MINI_APP_SHORT_NAME ||
    local.telegram_mini_app_short_name ||
    'tg_miniapp'
  ).trim()
  const title = (
    process.env.VITE_TELEGRAM_MINI_APP_TITLE ||
    process.env.TELEGRAM_MINI_APP_TITLE ||
    fileEnv.VITE_TELEGRAM_MINI_APP_TITLE ||
    fileEnv.TELEGRAM_MINI_APP_TITLE ||
    local.telegram_mini_app_title ||
    'Jigsaw GG'
  ).trim()
  return { bot, app, title }
}

export function resolveWorldSyncProfile(
  mode: string,
  repoRoot: string,
): string {
  const fileEnv = loadEnv(mode, repoRoot, '')
  const local = readLocalConfig(repoRoot)
  const raw =
    process.env.VITE_WORLD_SYNC_PROFILE ||
    process.env.WORLD_SYNC_PROFILE ||
    fileEnv.VITE_WORLD_SYNC_PROFILE ||
    fileEnv.WORLD_SYNC_PROFILE ||
    local.world_sync_profile ||
    'repaired'
  return raw.trim().toLowerCase() === 'relay' ? 'relay' : 'repaired'
}

export const DEFAULT_DEV_PORT = 5174

function readPortFile(repoRoot: string, name: string): number | undefined {
  try {
    const path = resolve(repoRoot, name)
    const raw = readFileSync(path, 'utf8').trim()
    const port = Number(raw)
    if (!Number.isInteger(port) || port < 1 || port > 65535) return undefined
    return port
  } catch {
    return undefined
  }
}

export function worktreeDevPort(repoRoot: string): number | undefined {
  return readPortFile(repoRoot, '.worktree-port')
}

export type WorktreeGameServerUrls = {
  http: string
  websocket: string
  webtransport: string
}

/** Local lobby / play origins for this worktree's Rust server, when setup picked ports. */
export function worktreeGameServerUrls(
  repoRoot: string,
): WorktreeGameServerUrls | undefined {
  const httpPort = readPortFile(repoRoot, '.worktree-http-port')
  const wtPort = readPortFile(repoRoot, '.worktree-webtransport-port')
  if (httpPort === undefined || wtPort === undefined) return undefined
  return {
    http: `http://127.0.0.1:${httpPort}`,
    websocket: `ws://127.0.0.1:${httpPort}`,
    webtransport: `https://127.0.0.1:${wtPort}`,
  }
}
