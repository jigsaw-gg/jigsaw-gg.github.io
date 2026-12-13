import { RELAY_ROOM, RELAY_WEBTRANSPORT_URL } from './config.ts'
import {
  asWritableBytes,
  encodePing,
  encodePong,
  formatBytesPreview,
  formatPing,
  formatPong,
  tryDecodePing,
  tryDecodePong,
} from './relayCodec.ts'
import {
  commit,
  finishPing,
  pushLog,
  relay,
  setStatus,
  stopAutoPingTimer,
} from './relayState.ts'
import { withClientId } from './relayClientUrl.ts'

const WT_CONNECT_TIMEOUT_MS = 4000

function supportsWebTransport(): boolean {
  return typeof WebTransport === 'function'
}

async function sendDatagram(
  writer: WritableStreamDefaultWriter<Uint8Array>,
  bytes: Uint8Array,
): Promise<void> {
  await writer.write(asWritableBytes(bytes))
}

async function pumpDatagrams(
  transport: WebTransport,
  gen: number,
  onBytes: (bytes: Uint8Array) => void | Promise<void>,
): Promise<void> {
  const reader = transport.datagrams.readable.getReader()
  try {
    while (gen === relay.generation) {
      const { value, done } = await reader.read()
      if (done) break
      if (!value) continue
      await onBytes(value)
    }
  } catch {
    /* transport closed or reset */
  } finally {
    try {
      reader.releaseLock()
    } catch {
      /* ignore */
    }
  }
}

async function waitForWebTransportReady(
  transport: WebTransport,
  label: string,
): Promise<void> {
  await Promise.race([
    transport.ready,
    new Promise<never>((_, reject) => {
      window.setTimeout(
        () => reject(new Error(`${label} connect timed out`)),
        WT_CONNECT_TIMEOUT_MS,
      )
    }),
  ])
}

export async function pingWebTransport(): Promise<void> {
  if (!relay.datagramWriter)
    throw new Error('WebTransport datagram writer missing')
  const nonce = crypto.randomUUID().slice(0, 8)
  const frame = encodePing(nonce)
  relay.pendingPing = { nonce, sentAt: performance.now() }
  pushLog('out', formatPing(nonce))
  await sendDatagram(relay.datagramWriter, frame)
}

export async function connectWebTransport(gen: number): Promise<boolean> {
  if (!supportsWebTransport()) {
    pushLog('info', 'WebTransport API not available in this browser')
    return false
  }

  const primaryUrl = withClientId(
    RELAY_WEBTRANSPORT_URL,
    `probe-primary-${crypto.randomUUID().slice(0, 8)}`,
  )
  const echoUrl = withClientId(
    RELAY_WEBTRANSPORT_URL,
    `probe-echo-${crypto.randomUUID().slice(0, 8)}`,
  )

  pushLog('info', `Trying WebTransport ${RELAY_WEBTRANSPORT_URL}`)
  const primary = new WebTransport(primaryUrl)
  const echo = new WebTransport(echoUrl)
  relay.primaryTransport = primary
  relay.echoTransport = echo

  try {
    await Promise.all([
      waitForWebTransportReady(primary, 'Primary WebTransport'),
      waitForWebTransportReady(echo, 'Echo WebTransport'),
    ])
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    pushLog('info', `WebTransport failed: ${message}`)
    try {
      primary.close()
    } catch {
      /* ignore */
    }
    try {
      echo.close()
    } catch {
      /* ignore */
    }
    if (relay.primaryTransport === primary) relay.primaryTransport = null
    if (relay.echoTransport === echo) relay.echoTransport = null
    return false
  }

  if (gen !== relay.generation) {
    primary.close()
    echo.close()
    return false
  }

  relay.datagramWriter = primary.datagrams.writable.getWriter()

  // Relay does not echo to the sender. A second WT session in the same room
  // answers protobuf PingRequest datagrams for RTT.
  void pumpDatagrams(echo, gen, async (bytes) => {
    const ping = tryDecodePing(bytes)
    if (!ping) return
    const { bytes: reply, pong } = encodePong(ping.nonce)
    const writer = echo.datagrams.writable.getWriter()
    try {
      await sendDatagram(writer, reply)
      pushLog('info', `echo → ${formatPong(pong.nonce, pong.serverTimeMs)}`)
    } finally {
      try {
        writer.releaseLock()
      } catch {
        /* ignore */
      }
    }
  })

  void pumpDatagrams(primary, gen, (bytes) => {
    const pong = tryDecodePong(bytes)
    if (pong) {
      finishPing(pong)
      return
    }
    pushLog('in', formatBytesPreview(bytes))
  })

  void primary.closed
    .then(() => {
      if (gen !== relay.generation) return
      if (relay.activeTransport !== 'webtransport') return
      pushLog('info', 'WebTransport closed')
      setStatus('disconnected')
      stopAutoPingTimer()
    })
    .catch((err: unknown) => {
      if (gen !== relay.generation) return
      if (relay.activeTransport !== 'webtransport') return
      const message = err instanceof Error ? err.message : String(err)
      pushLog('info', `WebTransport closed: ${message}`)
      setStatus('disconnected', message)
      stopAutoPingTimer()
    })

  relay.activeTransport = 'webtransport'
  commit({ transportType: 'webtransport' })
  setStatus('connected')
  pushLog(
    'info',
    `WebTransport connected (QUIC datagrams; room=${RELAY_ROOM}; echo peer for PingRequest/PongResponse)`,
  )
  return true
}
