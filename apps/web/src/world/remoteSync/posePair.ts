import { grabOffsetTrustworthy } from '../grabPresentation.ts'
import type { MotionPacket } from '../motion/index.ts'
import type { RelayPairMode } from './relayPosePairDiag.ts'

/** Drop cursor knots older than this when pairing a held sample. */
const CURSOR_HISTORY_MS = 400
const CURSOR_HISTORY_MAX = 16
/** Lerp across cursor knots at most this far apart. */
const MAX_BRACKET_MS = 160
/** Rewind/advance the latest cursor by at most this much before the offset locks. */
const REWIND_MAX_MS = 48
/** After this, accept a wider rewind so the piece does not stay on the board. */
export const OFFSET_PENDING_FALLBACK_MS = 180
const FALLBACK_REWIND_MS = 120

type CursorStamp = { x: number; y: number; t: number }

export function extendCursorHistory(
  prev: readonly CursorStamp[] | undefined,
  cursor: MotionPacket,
  clientTimeMs: number | undefined,
): readonly CursorStamp[] {
  if (cursor.hide) return []
  const prior = prev ?? []
  const t = clientTimeMs
  if (t == null || t <= 0) return prior
  const last = prior[prior.length - 1]
  if (last && (last.t === t || t < last.t)) return prior
  const next = [...prior, { x: cursor.x, y: cursor.y, t }]
  const cutoff = t - CURSOR_HISTORY_MS
  const trimmed = next.filter((sample) => sample.t >= cutoff)
  return trimmed.length > CURSOR_HISTORY_MAX
    ? trimmed.slice(-CURSOR_HISTORY_MAX)
    : trimmed
}

export type HeldCursorMatch = {
  x: number
  y: number
  mode: RelayPairMode
  skewMs: number
}

/**
 * Cursor position at the held sample's mover clock.
 * Prefers a lerp through stored knots; otherwise rewinds the latest cursor
 * by its own velocity for a short skew.
 */
export function matchHeldToCursor(input: {
  samples: readonly CursorStamp[] | undefined
  heldT: number | undefined
  cursorT: number | undefined
  cursor: MotionPacket
  held: MotionPacket
  allowLoose: boolean
}): HeldCursorMatch | null {
  const heldT = input.heldT
  if (heldT == null || heldT <= 0) return null
  const samples = input.samples ?? []
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i]
    const b = samples[i + 1]
    if (!a || !b || heldT < a.t || heldT > b.t) continue
    const span = b.t - a.t
    if (span > MAX_BRACKET_MS) continue
    const u = span <= 0 ? 0 : (heldT - a.t) / span
    const x = a.x + (b.x - a.x) * u
    const y = a.y + (b.y - a.y) * u
    if (!sameInstantGrab(input.held, input.cursor, x, y)) return null
    return { x, y, mode: 'lerp', skewMs: 0 }
  }
  const only = samples.length === 1 ? samples[0] : undefined
  if (only && Math.abs(only.t - heldT) <= 8) {
    if (!sameInstantGrab(input.held, input.cursor, only.x, only.y)) return null
    return { x: only.x, y: only.y, mode: 'lerp', skewMs: only.t - heldT }
  }

  const cursorT = input.cursorT
  if (cursorT == null || cursorT <= 0) return null
  const skewMs = heldT - cursorT
  const limit = input.allowLoose ? FALLBACK_REWIND_MS : REWIND_MAX_MS
  if (Math.abs(skewMs) > limit) return null
  const dt = skewMs / 1000
  const x = input.cursor.x + input.cursor.vx * dt
  const y = input.cursor.y + input.cursor.vy * dt
  if (!sameInstantGrab(input.held, input.cursor, x, y)) return null
  return {
    x,
    y,
    mode:
      input.allowLoose && Math.abs(skewMs) > REWIND_MAX_MS
        ? 'fallback'
        : 'rewind',
    skewMs,
  }
}

function sameInstantGrab(
  held: MotionPacket,
  cursor: MotionPacket,
  x: number,
  y: number,
): boolean {
  return grabOffsetTrustworthy(held, { ...cursor, x, y })
}
