import { StreamKind, type StreamFrame } from './gen/game_pb.ts'
import { event, withSpan } from '../otel/index.ts'
import { isWebTransportEnabled } from '../core/transportPrefs.ts'
import { WT_CONNECT_TIMEOUT_MS } from '../core/config.ts'
import {
  asWritableBytes,
  encodeStreamFrame,
  payloadToBytes,
  StreamFrameReader,
} from './framing.ts'
import {
  openWebTransport,
  playHelloFrame,
  supportsWebTransport,
} from './webTransport.ts'
import type { PlayEndpoints } from './gameClient.ts'

export type PlayTransportKind = 'webtransport' | 'websocket'

export interface PlayTransport {
  readonly kind: PlayTransportKind
  sendInput(frame: StreamFrame): void
  sendWorld(frame: StreamFrame): void
  /** WebTransport datagram. WebSocket ignores the bytes. */
  sendMotion(bytes: Uint8Array): void
  close(): void
}

export type PlayTransportHandlers = {
  onInputFrame: (frame: StreamFrame) => void
  onWorldFrame: (frame: StreamFrame) => void
  onMotion: (bytes: Uint8Array) => void
  onClose: (reason: string) => void
}

function openWebSocket(
  url: string,
  handlers: PlayTransportHandlers,
): Promise<PlayTransport> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url)
    socket.binaryType = 'arraybuffer'
    const frames = new StreamFrameReader()
    let closed = false
    let settled = false

    const finish = (reason: string) => {
      if (closed) return
      closed = true
      handlers.onClose(reason)
    }

    const timer = window.setTimeout(() => {
      if (settled) return
      settled = true
      socket.close()
      reject(new Error('WebSocket connect timed out'))
    }, WT_CONNECT_TIMEOUT_MS)

    socket.onopen = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      try {
        socket.send(asWritableBytes(encodeStreamFrame(playHelloFrame())))
      } catch (err) {
        socket.close()
        reject(
          err instanceof Error ? err : new Error('WebSocket hello send failed'),
        )
        return
      }
      resolve({
        kind: 'websocket',
        sendInput(frame) {
          if (closed || socket.readyState !== WebSocket.OPEN) return
          socket.send(asWritableBytes(encodeStreamFrame(frame)))
        },
        sendWorld(frame) {
          if (closed || socket.readyState !== WebSocket.OPEN) return
          socket.send(asWritableBytes(encodeStreamFrame(frame)))
        },
        sendMotion() {},
        close() {
          if (closed) return
          closed = true
          socket.close()
        },
      })
    }

    socket.onerror = () => {
      if (!settled) {
        settled = true
        window.clearTimeout(timer)
        reject(new Error('WebSocket failed to open'))
        return
      }
      finish('websocket error')
    }

    socket.onclose = () => {
      window.clearTimeout(timer)
      if (!settled) {
        settled = true
        reject(new Error('WebSocket closed before open'))
        return
      }
      finish('websocket closed')
    }

    // One StreamFrameReader: overlapping message handlers would interleave
    // pushes and apply Welcome / vote frames out of wire order.
    let inbound: Promise<void> = Promise.resolve()
    socket.onmessage = (event) => {
      const data = event.data
      inbound = inbound
        .then(async () => {
          if (closed) return
          const bytes = await payloadToBytes(data)
          if (!bytes || closed) return
          frames.push(bytes)
          for (;;) {
            const frame = frames.next()
            if (!frame) break
            if (frame.stream === StreamKind.INPUT) handlers.onInputFrame(frame)
            else handlers.onWorldFrame(frame)
          }
        })
        .catch((err: unknown) => {
          finish(err instanceof Error ? err.message : String(err))
        })
    }
  })
}

export type DialPlayTransportOptions = {
  /** Skip WebTransport and open the multiplexed WebSocket. */
  forceWebsocket?: boolean
}

/** Prefer WebTransport (two bidi streams); fall back to multiplexed WebSocket. */
export async function dialPlayTransport(
  endpoints: PlayEndpoints,
  handlers: PlayTransportHandlers,
  options: DialPlayTransportOptions = {},
): Promise<PlayTransport> {
  return withSpan('networking', 'game_play_dial', async (span) => {
    const wtSupported = supportsWebTransport()
    const wtEnabled = isWebTransportEnabled()
    const forceWebsocket = Boolean(options.forceWebsocket)
    span.setAttributes({
      wtSupported,
      wtEnabled,
      forceWebsocket,
      hasWebTransportUrl: Boolean(endpoints.webtransportUrl),
    })

    if (
      !forceWebsocket &&
      wtEnabled &&
      wtSupported &&
      endpoints.webtransportUrl
    ) {
      try {
        const transport = await openWebTransport(
          endpoints.webtransportUrl,
          handlers,
        )
        span.setAttribute('transport', 'webtransport')
        return transport
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        event('networking', 'game_play_webtransport_failed', {
          reason: message,
          urlHost: (() => {
            try {
              return new URL(endpoints.webtransportUrl).host
            } catch {
              return ''
            }
          })(),
        })
        span.addEvent('webtransport_failed', { reason: message })
        // fall through to WebSocket
      }
    }

    const transport = await openWebSocket(endpoints.websocketUrl, handlers)
    span.setAttribute('transport', 'websocket')
    return transport
  })
}
