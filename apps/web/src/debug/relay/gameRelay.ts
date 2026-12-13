import { event, withSpan } from '../../otel/index.ts'
import { isWebTransportEnabled } from '../../core/transportPrefs.ts'
import {
  connectWebSocket,
  connectWebTransport,
  pingWebSocket,
  pingWebTransport,
} from './relayConnect.ts'
import {
  closeSockets,
  commit,
  pushLog,
  relay,
  setStatus,
  stopAutoPingTimer,
} from './relayState.ts'
import type { RelaySnapshot } from './types.ts'

const AUTO_PING_MS = 1000

export function getGameRelaySnapshot(): RelaySnapshot {
  return relay.snapshot
}

export function subscribeGameRelay(listener: () => void): () => void {
  relay.listeners.add(listener)
  return () => {
    relay.listeners.delete(listener)
  }
}

export async function sendPing(): Promise<void> {
  if (relay.snapshot.status !== 'connected') return
  try {
    if (relay.activeTransport === 'webtransport' && relay.primaryTransport) {
      await pingWebTransport()
      return
    }
    if (relay.activeTransport === 'websocket' && relay.primarySocket) {
      if (relay.primarySocket.readyState !== WebSocket.OPEN) {
        pushLog('info', 'WebSocket not open; skip ping')
        return
      }
      pingWebSocket(relay.primarySocket)
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    pushLog('info', `Ping failed: ${message}`)
    commit({ error: message })
  }
}

export function setAutoPing(enabled: boolean): void {
  commit({ autoPing: enabled })
  stopAutoPingTimer()
  if (!enabled) return
  relay.autoPingTimer = setInterval(() => {
    void sendPing()
  }, AUTO_PING_MS)
  void sendPing()
}

async function connect(gen: number): Promise<void> {
  await withSpan('networking', 'relay_connect', async (span) => {
    setStatus('connecting')
    commit({ transportType: null, error: null, latencyMs: null })

    const wtEnabled = isWebTransportEnabled()
    span.setAttribute('wtEnabled', wtEnabled)
    if (wtEnabled && (await connectWebTransport(gen))) {
      span.setAttribute('transport', 'webtransport')
      if (gen === relay.generation) await sendPing()
      return
    }

    if (gen !== relay.generation) return

    if (await connectWebSocket(gen)) {
      span.setAttribute('transport', 'websocket')
      if (gen === relay.generation) await sendPing()
      return
    }

    if (gen !== relay.generation) return
    span.setAttribute('transport', 'none')
    setStatus('failed', 'Could not connect via WebTransport or WebSocket')
    pushLog('info', 'All transports failed')
  })
}

export function startGameRelay(): void {
  event('networking', 'relay_start')
  relay.generation += 1
  const gen = relay.generation
  stopAutoPingTimer()
  closeSockets()
  commit({
    messages: [],
    latencyMs: null,
    autoPing: false,
    error: null,
  })
  void connect(gen)
}

export function stopGameRelay(): void {
  event('networking', 'relay_stop')
  relay.generation += 1
  stopAutoPingTimer()
  closeSockets()
  setStatus('disconnected')
}

startGameRelay()
