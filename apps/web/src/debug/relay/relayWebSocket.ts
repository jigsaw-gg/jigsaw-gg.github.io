import { RELAY_ROOM, RELAY_WEBSOCKET_URL } from './config.ts'
import {
  asWritableBytes,
  encodePing,
  encodePong,
  formatBytesPreview,
  formatPing,
  formatPong,
  payloadToBytes,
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

export function pingWebSocket(socket: WebSocket): void {
  const nonce = crypto.randomUUID().slice(0, 8)
  const frame = encodePing(nonce)
  relay.pendingPing = { nonce, sentAt: performance.now() }
  pushLog('out', formatPing(nonce))
  socket.send(asWritableBytes(frame))
}

function waitForSocketOpen(socket: WebSocket, label: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onOpen = () => {
      cleanup()
      resolve()
    }
    const onError = () => {
      cleanup()
      reject(new Error(`${label} failed to open`))
    }
    const onClose = () => {
      cleanup()
      reject(new Error(`${label} closed before open`))
    }
    const cleanup = () => {
      socket.removeEventListener('open', onOpen)
      socket.removeEventListener('error', onError)
      socket.removeEventListener('close', onClose)
    }
    socket.addEventListener('open', onOpen)
    socket.addEventListener('error', onError)
    socket.addEventListener('close', onClose)
  })
}

export async function connectWebSocket(gen: number): Promise<boolean> {
  const primaryUrl = withClientId(
    RELAY_WEBSOCKET_URL,
    `probe-primary-${crypto.randomUUID().slice(0, 8)}`,
  )
  const echoUrl = withClientId(
    RELAY_WEBSOCKET_URL,
    `probe-echo-${crypto.randomUUID().slice(0, 8)}`,
  )

  pushLog('info', `Trying WebSocket ${RELAY_WEBSOCKET_URL}`)

  const primary = new WebSocket(primaryUrl)
  const echo = new WebSocket(echoUrl)
  primary.binaryType = 'arraybuffer'
  echo.binaryType = 'arraybuffer'
  relay.primarySocket = primary
  relay.echoSocket = echo

  try {
    await Promise.all([
      waitForSocketOpen(primary, 'Primary WebSocket'),
      waitForSocketOpen(echo, 'Echo WebSocket'),
    ])
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    pushLog('info', `WebSocket failed: ${message}`)
    primary.close()
    echo.close()
    if (relay.primarySocket === primary) relay.primarySocket = null
    if (relay.echoSocket === echo) relay.echoSocket = null
    return false
  }

  if (gen !== relay.generation) {
    primary.close()
    echo.close()
    return false
  }

  // Relay does not echo to the sender. A second socket in the same room
  // answers protobuf PingRequest frames for RTT.
  echo.addEventListener('message', (event) => {
    void (async () => {
      const bytes = await payloadToBytes(event.data)
      if (!bytes) return
      const ping = tryDecodePing(bytes)
      if (!ping) return
      const { bytes: reply, pong } = encodePong(ping.nonce)
      echo.send(asWritableBytes(reply))
      pushLog('info', `echo → ${formatPong(pong.nonce, pong.serverTimeMs)}`)
    })()
  })

  primary.addEventListener('message', (event) => {
    void (async () => {
      const bytes = await payloadToBytes(event.data)
      if (!bytes) {
        pushLog('in', String(event.data))
        return
      }
      const pong = tryDecodePong(bytes)
      if (pong) {
        finishPing(pong)
        return
      }
      pushLog('in', formatBytesPreview(bytes))
    })()
  })

  const onPrimaryGone = () => {
    if (gen !== relay.generation) return
    if (relay.activeTransport !== 'websocket') return
    pushLog('info', 'WebSocket disconnected')
    setStatus('disconnected')
    stopAutoPingTimer()
  }
  primary.addEventListener('close', onPrimaryGone)
  primary.addEventListener('error', onPrimaryGone)

  relay.activeTransport = 'websocket'
  commit({ transportType: 'websocket' })
  setStatus('connected')
  pushLog(
    'info',
    `WebSocket connected (room=${RELAY_ROOM}; echo peer for PingRequest/PongResponse)`,
  )
  return true
}
