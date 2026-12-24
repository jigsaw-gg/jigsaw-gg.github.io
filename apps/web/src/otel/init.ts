import { readOtelConfig } from './config.ts'
import { configureRuntime } from './runtime.ts'

let started = false
let sdkStarted = false
let flushTraces: (() => Promise<void>) | null = null

/**
 * Start the browser SDK. Spans are collected immediately and sent later
 * through the game server after the player opts in (local / worktree
 * sessions start opted in).
 */
export async function initOtel(): Promise<void> {
  if (started) return
  started = true

  const config = readOtelConfig()
  const [{ startOtelSdk, getTracer }, { createActiveRuntime }] =
    await Promise.all([import('./sdk.ts'), import('./active.ts')])
  const provider = startOtelSdk()
  sdkStarted = true
  flushTraces = () => provider.forceFlush().catch(() => undefined)
  configureRuntime(config, createActiveRuntime(getTracer()))
}

export function otelSdkStarted(): boolean {
  return sdkStarted
}

/** Push pending spans after refocus or before diagnostics (no-op when OTEL off). */
export function flushOtelTraces(): Promise<void> {
  if (!flushTraces) return Promise.resolve()
  const startedAt = performance.now()
  return flushTraces()
    .then(() => {
      if (import.meta.env.DEV) {
        void import('../dev/otelDiagLog.ts').then(({ otelDiagLog }) =>
          otelDiagLog('flush_ok', {
            ms: Math.round(performance.now() - startedAt),
          }),
        )
      }
    })
    .catch((err: unknown) => {
      if (import.meta.env.DEV) {
        void import('../dev/otelDiagLog.ts').then(({ otelDiagLog }) =>
          otelDiagLog('flush_fail', {
            err: err instanceof Error ? err.message : String(err),
          }),
        )
      }
    })
}
