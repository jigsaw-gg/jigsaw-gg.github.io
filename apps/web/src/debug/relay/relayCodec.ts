import { create, fromBinary, toBinary } from '@bufbuild/protobuf'
import {
  PingRequestSchema,
  PongResponseSchema,
  type PingRequest,
  type PongResponse,
} from '../../network/gen/relay_pb.ts'

const decoder = new TextDecoder()

export function bytesFromPayload(data: unknown): Uint8Array | null {
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  }
  return null
}

export async function payloadToBytes(
  data: unknown,
): Promise<Uint8Array | null> {
  const direct = bytesFromPayload(data)
  if (direct) return direct
  if (data instanceof Blob) return new Uint8Array(await data.arrayBuffer())
  if (typeof data === 'string') return new TextEncoder().encode(data)
  return null
}

export function formatBytesPreview(bytes: Uint8Array): string {
  try {
    return decoder.decode(bytes)
  } catch {
    return `<${bytes.byteLength} bytes>`
  }
}

export function formatPing(nonce: string): string {
  return `PingRequest { nonce: ${JSON.stringify(nonce)} }`
}

export function formatPong(nonce: string, serverTimeMs: bigint): string {
  return `PongResponse { nonce: ${JSON.stringify(nonce)}, serverTimeMs: ${serverTimeMs.toString()} }`
}

export function encodePing(nonce: string): Uint8Array {
  return toBinary(PingRequestSchema, create(PingRequestSchema, { nonce }))
}

export function encodePong(
  nonce: string,
  serverTimeMs = BigInt(Date.now()),
): {
  bytes: Uint8Array
  pong: PongResponse
} {
  const pong = create(PongResponseSchema, { nonce, serverTimeMs })
  return { bytes: toBinary(PongResponseSchema, pong), pong }
}

export function tryDecodePing(bytes: Uint8Array): PingRequest | null {
  try {
    const ping = fromBinary(PingRequestSchema, bytes)
    if (!ping.nonce) return null
    // PongResponse shares field 1 (nonce). Reject frames that carry field 2
    // (server_time_ms), which only PongResponse sets on the wire.
    const asPong = fromBinary(PongResponseSchema, bytes)
    if (asPong.serverTimeMs !== 0n) return null
    return ping
  } catch {
    return null
  }
}

export function tryDecodePong(bytes: Uint8Array): PongResponse | null {
  try {
    const pong = fromBinary(PongResponseSchema, bytes)
    // PingRequest decodes as Pong with serverTimeMs=0; require a real pong.
    if (!pong.nonce || pong.serverTimeMs === 0n) return null
    return pong
  } catch {
    return null
  }
}

/** Copy into a standalone ArrayBuffer view for WebSocket / WebTransport writers. */
export function asWritableBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes)
}
