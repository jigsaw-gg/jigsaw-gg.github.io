import { readOtelConfig } from './config.ts'
import { configureRuntime } from './runtime.ts'

let started = false
let flushTraces: (() => Promise<void>) | null = null

/**
 * Start OTLP export when an endpoint is inlined. No-op in production / Pages
 * builds (Vite forces empty OTEL env) and when the endpoint is unset.
 */
export async function initOtel(): Promise<void> {
  if (started) return
  started = true

  // Production builds replace this with `if (true) return` so the SDK chunk
  // (and `@opentelemetry/api`) is dropped from the GitHub Pages bundle.
  if (import.meta.env.PROD) return

  const config = readOtelConfig()
  if (!config.endpoint) return

  const [{ startOtelSdk, getTracer }, { createActiveRuntime }] =
    await Promise.all([import('./sdk.ts'), import('./active.ts')])
  const provider = startOtelSdk(config)
  flushTraces = () => provider.forceFlush().catch(() => undefined)
  configureRuntime(config, createActiveRuntime(getTracer()))
}

/** Push pending spans after refocus or before diagnostics (no-op when OTEL off). */
export function flushOtelTraces(): Promise<void> {
  if (!flushTraces) return Promise.resolve()
  const started = performance.now()
  return flushTraces()
    .then(() => {
      if (import.meta.env.DEV) {
        void import('../dev/otelDiagLog.ts').then(({ otelDiagLog }) =>
          otelDiagLog('flush_ok', {
            ms: Math.round(performance.now() - started),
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
