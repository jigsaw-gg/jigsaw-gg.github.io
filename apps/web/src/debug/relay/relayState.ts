import { RELAY_WEBSOCKET_URL, RELAY_WEBTRANSPORT_URL } from './config.ts'
import { formatPong } from './relayCodec.ts'
import type { PongResponse } from '../../network/gen/relay_pb.ts'
import type { PendingPing } from './relayTypes.ts'
import type {
  RelayLogEntry,
  RelaySnapshot,
  RelayStatus,
  RelayTransport,
} from './types.ts'

const MAX_MESSAGES = 40

export type { PendingPing } from './relayTypes.ts'

export const relay = {
  nextLogId: 1,
  autoPingTimer: null as ReturnType<typeof setInterval> | null,
  generation: 0,
  forceWebsocket: false,
  pendingPing: null as PendingPing | null,
  activeTransport: null as RelayTransport | null,
  primaryTransport: null as WebTransport | null,
  echoTransport: null as WebTransport | null,
  primarySocket: null as WebSocket | null,
  echoSocket: null as WebSocket | null,
  datagramWriter: null as WritableStreamDefaultWriter<Uint8Array> | null,
  onWebTransportGone: null as ((reason: string) => void) | null,
  listeners: new Set<() => void>(),
  snapshot: {
    transportType: null,
    status: 'connecting',
    latencyMs: null,
    messages: [],
    error: null,
    autoPing: false,
    webtransportUrl: RELAY_WEBTRANSPORT_URL,
    websocketUrl: RELAY_WEBSOCKET_URL,
  } as RelaySnapshot,
}

export function commit(patch: Partial<RelaySnapshot>): void {
  relay.snapshot = { ...relay.snapshot, ...patch }
  for (const listener of relay.listeners) listener()
}

export function pushLog(
  direction: RelayLogEntry['direction'],
  text: string,
): void {
  const entry: RelayLogEntry = {
    id: relay.nextLogId,
    at: new Date().toISOString(),
    direction,
    text,
  }
  relay.nextLogId += 1
  commit({
    messages: [entry, ...relay.snapshot.messages].slice(0, MAX_MESSAGES),
  })
}

export function setStatus(
  status: RelayStatus,
  error: string | null = null,
): void {
  commit({ status, error })
}

export function stopAutoPingTimer(): void {
  if (relay.autoPingTimer !== null) {
    clearInterval(relay.autoPingTimer)
    relay.autoPingTimer = null
  }
}

export function closeSockets(): void {
  if (relay.datagramWriter) {
    try {
      relay.datagramWriter.releaseLock()
    } catch {
      /* ignore */
    }
    relay.datagramWriter = null
  }
  for (const transport of [relay.primaryTransport, relay.echoTransport]) {
    if (!transport) continue
    try {
      transport.close()
    } catch {
      /* ignore */
    }
  }
  relay.primaryTransport = null
  relay.echoTransport = null
  if (relay.primarySocket) {
    relay.primarySocket.onopen = null
    relay.primarySocket.onclose = null
    relay.primarySocket.onerror = null
    relay.primarySocket.onmessage = null
    relay.primarySocket.close()
    relay.primarySocket = null
  }
  if (relay.echoSocket) {
    relay.echoSocket.onopen = null
    relay.echoSocket.onclose = null
    relay.echoSocket.onerror = null
    relay.echoSocket.onmessage = null
    relay.echoSocket.close()
    relay.echoSocket = null
  }
  relay.activeTransport = null
  relay.pendingPing = null
}

export function finishPing(pong: PongResponse): void {
  if (!relay.pendingPing || relay.pendingPing.nonce !== pong.nonce) return
  const latencyMs = Math.round(performance.now() - relay.pendingPing.sentAt)
  relay.pendingPing = null
  pushLog('in', formatPong(pong.nonce, pong.serverTimeMs))
  commit({ latencyMs })
}
