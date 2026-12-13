import { create } from '@bufbuild/protobuf'
import {
  ClientEnvelopeSchema,
  HeartbeatSchema,
  StreamFrameSchema,
  StreamKind,
  type StreamFrame,
} from './gen/game_pb.ts'
import { WT_CONNECT_TIMEOUT_MS } from '../core/config.ts'
import {
  asWritableBytes,
  encodeStreamFrame,
  StreamFrameReader,
} from './framing.ts'
import type { PlayTransport, PlayTransportHandlers } from './playTransport.ts'

export function supportsWebTransport(): boolean {
  return typeof WebTransport === 'function'
}

async function waitForWebTransportReady(
  transport: WebTransport,
): Promise<void> {
  await Promise.race([
    transport.ready,
    new Promise<never>((_, reject) => {
      window.setTimeout(
        () => reject(new Error('WebTransport connect timed out')),
        WT_CONNECT_TIMEOUT_MS,
      )
    }),
  ])
}

async function pumpDatagrams(
  readable: ReadableStream<Uint8Array>,
  onMotion: (bytes: Uint8Array) => void,
  onError: (reason: string) => void,
): Promise<void> {
  const reader = readable.getReader()
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (!value) continue
      onMotion(value)
    }
  } catch (err) {
    onError(err instanceof Error ? err.message : String(err))
  } finally {
    try {
      reader.releaseLock()
    } catch {
      /* ignore */
    }
  }
}

async function pumpWtStream(
  readable: ReadableStream<Uint8Array>,
  onFrame: (frame: StreamFrame) => void,
  onError: (reason: string) => void,
): Promise<void> {
  const reader = readable.getReader()
  const frames = new StreamFrameReader()
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (!value) continue
      frames.push(value)
      for (;;) {
        const frame = frames.next()
        if (!frame) break
        onFrame(frame)
      }
    }
  } catch (err) {
    onError(err instanceof Error ? err.message : String(err))
  } finally {
    try {
      reader.releaseLock()
    } catch {
      /* ignore */
    }
  }
}

/** Server drops idle play sockets until the first client StreamFrame arrives. */
export function playHelloFrame(): StreamFrame {
  return create(StreamFrameSchema, {
    stream: StreamKind.INPUT,
    seq: 0n,
    timeMs: BigInt(Date.now()),
    body: {
      case: 'client',
      value: create(ClientEnvelopeSchema, {
        body: {
          case: 'heartbeat',
          value: create(HeartbeatSchema, { nonce: 'open' }),
        },
      }),
    },
  })
}

export async function openWebTransport(
  url: string,
  handlers: PlayTransportHandlers,
): Promise<PlayTransport> {
  const transport = new WebTransport(url)
  await waitForWebTransportReady(transport)

  const inputStream = await transport.createBidirectionalStream()
  const worldStream = await transport.createBidirectionalStream()
  const inputWriter = inputStream.writable.getWriter()
  const worldWriter = worldStream.writable.getWriter()
  const motionWriter = transport.datagrams.writable.getWriter()
  let closed = false

  const finish = (reason: string) => {
    if (closed) return
    closed = true
    handlers.onClose(reason)
  }

  void pumpWtStream(inputStream.readable, handlers.onInputFrame, finish).then(
    () => finish('input stream ended'),
  )
  void pumpWtStream(worldStream.readable, handlers.onWorldFrame, finish).then(
    () => finish('world stream ended'),
  )
  void pumpDatagrams(transport.datagrams.readable, handlers.onMotion, finish)

  void transport.closed
    .then(() => finish('webtransport closed'))
    .catch((err: unknown) => {
      finish(err instanceof Error ? err.message : String(err))
    })

  // Classify first accepted stream as INPUT for the server.
  await inputWriter.write(asWritableBytes(encodeStreamFrame(playHelloFrame())))

  return {
    kind: 'webtransport',
    sendInput(frame) {
      if (closed) return
      void inputWriter
        .write(asWritableBytes(encodeStreamFrame(frame)))
        .catch(() => {
          finish('input write failed')
        })
    },
    sendWorld(frame) {
      if (closed) return
      void worldWriter
        .write(asWritableBytes(encodeStreamFrame(frame)))
        .catch(() => {
          finish('world write failed')
        })
    },
    sendMotion(bytes) {
      if (closed) return
      void motionWriter.write(asWritableBytes(bytes)).catch(() => {
        /* a lost datagram must not close the session */
      })
    },
    close() {
      if (closed) return
      closed = true
      try {
        transport.close()
      } catch {
        /* ignore */
      }
    },
  }
}
