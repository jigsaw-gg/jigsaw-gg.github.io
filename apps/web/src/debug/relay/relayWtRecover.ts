import { event } from '../../otel/index.ts'
import { isWebTransportEnabled } from '../../core/transportPrefs.ts'
import {
  WT_PROBE_RETRY_MS,
  WT_STABLE_MS,
  closeWebTransportProbe,
  openWebTransportProbe,
  sleepMs,
  waitForWebTransportStable,
} from '../../network/wtRecover.ts'
import { RELAY_WEBTRANSPORT_URL } from './config.ts'
import { withClientId } from './relayClientUrl.ts'
import { pushLog, relay } from './relayState.ts'

/** Ping with no pong this long on WebTransport counts as a stall. */
export const RELAY_WT_STALL_MS = 2000
const STALL_POLL_MS = 250

let recoverAbort: AbortController | null = null
let recoverProbe: WebTransport | null = null
let stallTimer: ReturnType<typeof setInterval> | null = null
let reconnectRelay: (() => void) | null = null

export function setRelayWtReconnect(reconnect: () => void): void {
  reconnectRelay = reconnect
}

export function stopRelayWtRecover(): void {
  recoverAbort?.abort()
  recoverAbort = null
  closeWebTransportProbe(recoverProbe)
  recoverProbe = null
}

export function stopRelayWtStallWatch(): void {
  if (stallTimer === null) return
  clearInterval(stallTimer)
  stallTimer = null
}

export function startRelayWtStallWatch(
  gen: number,
  onStall: (reason: string) => void,
): void {
  stopRelayWtStallWatch()
  stallTimer = setInterval(() => {
    if (gen !== relay.generation) return
    if (relay.activeTransport !== 'webtransport') return
    const pending = relay.pendingPing
    if (!pending) return
    if (performance.now() - pending.sentAt < RELAY_WT_STALL_MS) return
    onStall('WebTransport ping stalled')
  }, STALL_POLL_MS)
}

export function startRelayWtRecover(): void {
  if (recoverAbort) return
  if (!isWebTransportEnabled()) return
  const abort = new AbortController()
  recoverAbort = abort
  void runRelayWtRecover(abort.signal)
}

async function runRelayWtRecover(signal: AbortSignal): Promise<void> {
  while (!signal.aborted && relay.forceWebsocket) {
    const probeUrl = withClientId(
      RELAY_WEBTRANSPORT_URL,
      `probe-recover-${crypto.randomUUID().slice(0, 8)}`,
    )
    try {
      const probe = await openWebTransportProbe(probeUrl)
      if (signal.aborted) {
        closeWebTransportProbe(probe)
        return
      }
      recoverProbe = probe
      const stable = await waitForWebTransportStable(
        probe,
        WT_STABLE_MS,
        signal,
      )
      closeWebTransportProbe(probe)
      recoverProbe = null
      if (!stable || signal.aborted) {
        if (!signal.aborted) await sleepMs(WT_PROBE_RETRY_MS, signal)
        continue
      }
      relay.forceWebsocket = false
      stopRelayWtRecover()
      pushLog('info', 'WebTransport stable for 60s; switching back')
      event('networking', 'relay_webtransport_restored')
      reconnectRelay?.()
      return
    } catch {
      if (signal.aborted) return
      await sleepMs(WT_PROBE_RETRY_MS, signal)
    }
  }
}
