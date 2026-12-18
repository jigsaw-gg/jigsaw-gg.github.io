import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { browserLogPlugin } from '../../dev/browserLogPlugin.ts'
import { lanHttpsOptions } from '../../dev/devHttps.ts'
import { viteBuildMetaPlugin } from './build/viteBuildMetaPlugin.ts'
import { viteConfigJsonRestartPlugin } from './build/viteConfigJsonRestartPlugin.ts'
import {
  telegramSdkSsrStub,
  vitePrerenderHomePlugin,
} from './build/vitePrerenderHomePlugin.ts'
import {
  DEFAULT_DEV_PORT,
  resolveBuildInfo,
  resolveOtel,
  resolveTelegramIdentity,
  resolveWorldSyncProfile,
  worktreeDevPort,
  worktreeGameServerUrls,
} from './build/viteClientEnv.ts'
import {
  duplicateAgentsMd,
  githubPagesSpaFallback,
  shareImageCacheBust,
} from './build/vitePagesPlugins.ts'

const webRoot = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = resolve(webRoot, '../..')

export default defineConfig(({ mode }) => {
  const port = worktreeDevPort(repoRoot) ?? DEFAULT_DEV_PORT
  const build = resolveBuildInfo()
  const telegram = resolveTelegramIdentity(mode, repoRoot)
  const otel = resolveOtel(mode, repoRoot)
  const worldSyncProfile = resolveWorldSyncProfile(mode, repoRoot)
  const gameUrls =
    mode === 'production' ? undefined : worktreeGameServerUrls(repoRoot)
  const https = lanHttpsOptions()
  const server = {
    host: '127.0.0.1' as const,
    port,
    strictPort: true as const,
    ...(https ? { https } : {}),
  }
  return {
    root: webRoot,
    envDir: repoRoot,
    // jigsaw-gg.github.io is served from the domain root.
    base: '/',
    server,
    ssr: {
      // Keep the Telegram SDK inside Vite SSR so the stub can replace it.
      noExternal: ['@twa-dev/sdk'],
    },
    plugins: [
      viteBuildMetaPlugin(repoRoot),
      viteConfigJsonRestartPlugin(repoRoot),
      telegramSdkSsrStub(),
      react(),
      shareImageCacheBust(webRoot),
      githubPagesSpaFallback(webRoot),
      duplicateAgentsMd(webRoot),
      vitePrerenderHomePlugin(webRoot),
      browserLogPlugin(),
    ],
    define: {
      'import.meta.env.VITE_TELEGRAM_BOT_USERNAME': JSON.stringify(
        telegram.bot,
      ),
      'import.meta.env.VITE_TELEGRAM_MINI_APP_SHORT_NAME': JSON.stringify(
        telegram.app,
      ),
      'import.meta.env.VITE_TELEGRAM_MINI_APP_TITLE': JSON.stringify(
        telegram.title,
      ),
      'import.meta.env.VITE_BUILD_COMMIT': JSON.stringify(build.commit),
      'import.meta.env.VITE_BUILD_COMMIT_LOG': JSON.stringify(build.log),
      'import.meta.env.VITE_OTEL_EXPORTER_OTLP_HTTP_ENDPOINT': JSON.stringify(
        otel.endpoint,
      ),
      'import.meta.env.VITE_OTEL_OTEL_EXPORTER_OTLP_USERNAME': JSON.stringify(
        otel.username,
      ),
      'import.meta.env.VITE_OTEL_OTEL_EXPORTER_OTLP_PASSWORD': JSON.stringify(
        otel.password,
      ),
      'import.meta.env.VITE_OTEL_OTEL_EXPORTER_OTLP_ORGANIZATION':
        JSON.stringify(otel.organization),
      'import.meta.env.VITE_OTEL_ENABLED_FOR': JSON.stringify(otel.enabledFor),
      'import.meta.env.VITE_WORLD_SYNC_PROFILE':
        JSON.stringify(worldSyncProfile),
      ...(gameUrls
        ? {
            'import.meta.env.VITE_GAME_HTTP_URL': JSON.stringify(gameUrls.http),
            'import.meta.env.VITE_GAME_WEBSOCKET_URL': JSON.stringify(
              gameUrls.websocket,
            ),
            'import.meta.env.VITE_GAME_WEBTRANSPORT_URL': JSON.stringify(
              gameUrls.webtransport,
            ),
          }
        : {}),
    },
  }
})
