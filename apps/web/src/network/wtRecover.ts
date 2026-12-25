import { WT_CONNECT_TIMEOUT_MS } from '../core/config.ts'
import { supportsWebTransport } from './webTransport.ts'

/** Background WebTransport must stay open this long before play or relay switches back. */
export const WT_STABLE_MS = 60_000
/** Pause after a failed background WebTransport probe. */
export const WT_PROBE_RETRY_MS = 2_000

/** Handshake-only probe. `/game` would attach a second play session. */
export function webTransportProbeUrl(playOrRelayUrl: string): string {
  try {
    return new URL('/relay', playOrRelayUrl).toString()
  } catch {
    return ''
  }
}

export async function openWebTransportProbe(
  url: string,
): Promise<WebTransport> {
  if (!url || !supportsWebTransport()) {
    throw new Error('WebTransport probe unavailable')
  }
  const transport = new WebTransport(url)
  try {
    await Promise.race([
      transport.ready,
      new Promise<never>((_, reject) => {
        window.setTimeout(
          () => reject(new Error('WebTransport probe timed out')),
          WT_CONNECT_TIMEOUT_MS,
        )
      }),
    ])
    return transport
  } catch (err) {
    try {
      transport.close()
    } catch {
      /* ignore */
    }
    throw err instanceof Error ? err : new Error(String(err))
  }
}

export function closeWebTransportProbe(transport: WebTransport | null): void {
  if (!transport) return
  try {
    transport.close()
  } catch {
    /* ignore */
  }
}

/** True when `transport` stays open for `stableMs` without closing. */
export function waitForWebTransportStable(
  transport: WebTransport,
  stableMs: number,
  signal: AbortSignal,
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      resolve(ok)
    }
    const onAbort = () => finish(false)
    const timer = window.setTimeout(() => finish(true), stableMs)
    signal.addEventListener('abort', onAbort)
    void transport.closed.then(
      () => finish(false),
      () => finish(false),
    )
    if (signal.aborted) finish(false)
  })
}

export function sleepMs(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      window.clearTimeout(timer)
      resolve()
    }
    signal.addEventListener('abort', onAbort)
  })
}
