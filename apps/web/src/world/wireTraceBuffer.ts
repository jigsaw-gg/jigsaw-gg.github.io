import { idFromIndex } from './groups/index.ts'
import { dequantize } from './motion/index.ts'
import type { CursorTarget } from './models.ts'
import { WIRE_TICK_CURSOR_JUMP_PX } from './wireIngress.ts'

export const WIRE_TRACE_RETAIN_MS = 1000
const WIRE_TRACE_HELD_JUMP_PX = WIRE_TICK_CURSOR_JUMP_PX
const WIRE_TRACE_SEGMENT_MAX_MS = 400

export type WireTraceKind = 'cursor' | 'held_anchor' | 'piece_rest'

export type WireTracePoint = {
  t: number
  x: number
  y: number
  /** Position arrived on a missing-updates reply, not a live datagram. */
  recovered?: boolean
}

export type WireTraceTrack = {
  key: string
  kind: WireTraceKind
  playerId?: string
  pieceId?: string
  points: WireTracePoint[]
}

export type WirePieceDelta = {
  pieceIndex: number
  xQ: number
  yQ: number
  rev: number
}

type TrackMeta = {
  kind: WireTraceKind
  playerId?: string
  pieceId?: string
}

export class WireTraceBuffer {
  private readonly tracks = new Map<string, WireTraceTrack>()

  clear(): void {
    this.tracks.clear()
  }

  push(
    key: string,
    meta: TrackMeta,
    x: number,
    y: number,
    t: number,
    maxJumpPx?: number,
    recovered = false,
  ): void {
    let track = this.tracks.get(key)
    if (!track) {
      track = {
        key,
        kind: meta.kind,
        playerId: meta.playerId,
        pieceId: meta.pieceId,
        points: [],
      }
      this.tracks.set(key, track)
    }
    const points = track.points
    const last = points[points.length - 1]
    if (recovered && last && last.x === x && last.y === y) {
      last.recovered = true
      return
    }
    if (last && last.t === t && last.x === x && last.y === y) return
    if (last && last.x === x && last.y === y) return
    if (
      last &&
      maxJumpPx !== undefined &&
      maxJumpPx > 0 &&
      t - last.t < WIRE_TRACE_SEGMENT_MAX_MS
    ) {
      const jump = Math.hypot(x - last.x, y - last.y)
      if (jump > maxJumpPx) return
    }
    points.push(recovered ? { t, x, y, recovered: true } : { t, x, y })
    this.pruneTrack(track, t)
  }

  snapshot(now = performance.now()): readonly WireTraceTrack[] {
    const minT = now - WIRE_TRACE_RETAIN_MS
    const out: WireTraceTrack[] = []
    for (const track of this.tracks.values()) {
      const points = track.points.filter((p) => p.t >= minT)
      if (points.length < 2) continue
      out.push({ ...track, points })
    }
    return out
  }

  private pruneTrack(track: WireTraceTrack, now: number): void {
    const minT = now - WIRE_TRACE_RETAIN_MS
    while (track.points.length > 0 && track.points[0]!.t < minT) {
      track.points.shift()
    }
    if (track.points.length < 2) return
    const maxPoints = 96
    if (track.points.length > maxPoints) {
      track.points.splice(0, track.points.length - maxPoints)
    }
  }
}

/** Record filtered wire poses (post tick ingress — matches presentation). */
export function recordWireTraceSamples(input: {
  buffer: WireTraceBuffer
  localPlayerId: string
  cols: number
  wireCursors: ReadonlyMap<string, CursorTarget>
  heldByPlayer: ReadonlyMap<string, { x: number; y: number }>
  pieceDeltas: readonly WirePieceDelta[]
  pieceRevIsStale: (pieceIndex: number, rev: number) => boolean
  nowMs?: number
}): void {
  const t = input.nowMs ?? performance.now()
  for (const [playerId, wire] of input.wireCursors) {
    if (playerId === input.localPlayerId || wire.hide) continue
    input.buffer.push(
      `cursor:${playerId}`,
      { kind: 'cursor', playerId },
      wire.x,
      wire.y,
      t,
    )
  }
  for (const [playerId, held] of input.heldByPlayer) {
    if (playerId === input.localPlayerId) continue
    input.buffer.push(
      `held:${playerId}`,
      { kind: 'held_anchor', playerId },
      held.x,
      held.y,
      t,
      WIRE_TRACE_HELD_JUMP_PX,
    )
  }
  for (const state of input.pieceDeltas) {
    if (input.pieceRevIsStale(state.pieceIndex, state.rev)) continue
    const pieceId = idFromIndex(state.pieceIndex, input.cols)
    input.buffer.push(
      `piece:${pieceId}`,
      { kind: 'piece_rest', pieceId },
      dequantize(state.xQ),
      dequantize(state.yQ),
      t,
      WIRE_TRACE_HELD_JUMP_PX,
    )
  }
}

/** Cursor sample filled in by GetMissingUpdates. Drawn as a red square. */
export function recordRecoveredWireCursors(input: {
  buffer: WireTraceBuffer
  localPlayerId: string
  wireCursors: ReadonlyMap<string, CursorTarget>
  playerIds: readonly string[]
  nowMs?: number
}): void {
  const t = input.nowMs ?? performance.now()
  for (const playerId of input.playerIds) {
    if (playerId === input.localPlayerId) continue
    const wire = input.wireCursors.get(playerId)
    if (!wire || wire.hide) continue
    input.buffer.push(
      `cursor:${playerId}`,
      { kind: 'cursor', playerId },
      wire.x,
      wire.y,
      t,
      undefined,
      true,
    )
  }
}
