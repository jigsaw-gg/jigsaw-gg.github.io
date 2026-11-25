import { resolve } from 'node:path'
import type { Plugin, ViteDevServer } from 'vite'

const DEBOUNCE_MS = 300

/**
 * `config.json` feeds `vite.config.ts` `define` (e.g. `VITE_WORLD_SYNC_PROFILE`,
 * Telegram). A browser full reload is not enough — restart so config re-parses.
 */
export function viteConfigJsonRestartPlugin(repoRoot: string): Plugin {
  const configPath = resolve(repoRoot, 'config.json')
  let debounce: ReturnType<typeof setTimeout> | undefined
  let serverRef: ViteDevServer | null = null

  return {
    name: 'config-json-restart',
    configureServer(server) {
      serverRef = server
      server.watcher.add(configPath)
      const scheduleRestart = (file: string) => {
        if (resolve(file) !== configPath || !serverRef) return
        clearTimeout(debounce)
        debounce = setTimeout(() => {
          serverRef!.config.logger.info(
            '[config.json] changed → restarting dev server (Vite define)',
          )
          void serverRef!.restart().catch((err: unknown) => {
            serverRef!.config.logger.error(
              `[config.json] dev server restart failed: ${String(err)}`,
            )
          })
        }, DEBOUNCE_MS)
      }
      server.watcher.on('change', scheduleRestart)
      server.watcher.on('add', scheduleRestart)
      server.watcher.on('unlink', scheduleRestart)
    },
  }
}
