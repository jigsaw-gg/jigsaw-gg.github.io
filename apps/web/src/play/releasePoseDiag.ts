import { event } from '../otel/index.ts'
import type { Placement } from '../world/placement/index.ts'

/** Temporary investigation id for the R81BS group-release rewind. */
export const RELEASE_POSE_DIAG_MARKER = 'r81bs-group-release'

const MARKER_ATTR = 'jigsaw.diagnostic.session_marker'
const WINDOW_MS = 1500
const MOVE_PX = 16

type ReleaseSample = { x: number; y: number }

let pending: {
  atMs: number
  byId: Map<string, ReleaseSample>
} | null = null

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function markerAttrs(): Record<string, string> {
  return { [MARKER_ATTR]: RELEASE_POSE_DIAG_MARKER }
}

/** Remember the pose just committed locally, and mark it on the trace. */
export function noteDiagLocalRelease(input: {
  placements: readonly Placement[]
  memberIds: readonly string[]
  boardRev: number | undefined
  profile: string
}): void {
  const byId = new Map<string, ReleaseSample>()
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const id of input.memberIds) {
    const piece = input.placements.find((item) => item.id === id)
    if (!piece) continue
    byId.set(id, { x: round1(piece.x), y: round1(piece.y) })
    minX = Math.min(minX, piece.x)
    minY = Math.min(minY, piece.y)
    maxX = Math.max(maxX, piece.x)
    maxY = Math.max(maxY, piece.y)
  }
  pending = { atMs: performance.now(), byId }
  event('piece-logic', 'game.diag.release_commit', {
    ...markerAttrs(),
    profile: input.profile,
    memberCount: input.memberIds.length,
    boardRev: input.boardRev,
    minX: Number.isFinite(minX) ? round1(minX) : undefined,
    minY: Number.isFinite(minY) ? round1(minY) : undefined,
    maxX: Number.isFinite(maxX) ? round1(maxX) : undefined,
    maxY: Number.isFinite(maxY) ? round1(maxY) : undefined,
  })
}

/**
 * A placement change of a just-released piece. `source` is `tick`, `pose`,
 * or `shared` (React board copied the world view over the local drop).
 */
export function noteDiagBoardMove(input: {
  before: readonly Placement[]
  after: readonly Placement[]
  source: 'tick' | 'pose' | 'shared'
  tickId?: number
  boardRev?: number
  holdingCount?: number
  heldIds?: ReadonlySet<string>
}): void {
  const snap = pending
  if (!snap || snap.byId.size === 0) return
  const ageMs = Math.round(performance.now() - snap.atMs)
  if (ageMs > WINDOW_MS) {
    pending = null
    return
  }
  const beforeById = new Map(input.before.map((piece) => [piece.id, piece]))
  let moved = 0
  let maxPx = 0
  let sample: {
    id: string
    prevX: number
    prevY: number
    nextX: number
    nextY: number
    releaseX: number
    releaseY: number
  } | null = null
  for (const piece of input.after) {
    const released = snap.byId.get(piece.id)
    const prev = beforeById.get(piece.id)
    if (!released || !prev) continue
    const distance = Math.hypot(piece.x - prev.x, piece.y - prev.y)
    if (distance < MOVE_PX) continue
    moved += 1
    if (distance < maxPx) continue
    maxPx = distance
    sample = {
      id: piece.id,
      prevX: round1(prev.x),
      prevY: round1(prev.y),
      nextX: round1(piece.x),
      nextY: round1(piece.y),
      releaseX: released.x,
      releaseY: released.y,
    }
  }
  if (!sample) return
  event('piece-logic', 'game.diag.piece_rewind', {
    ...markerAttrs(),
    source: input.source,
    ageMs,
    movedCount: moved,
    maxPx: round1(maxPx),
    pieceId: sample.id,
    prevX: sample.prevX,
    prevY: sample.prevY,
    nextX: sample.nextX,
    nextY: sample.nextY,
    releaseX: sample.releaseX,
    releaseY: sample.releaseY,
    tickId: input.tickId,
    boardRev: input.boardRev,
    holdingCount: input.holdingCount,
    pieceHeld: input.heldIds?.has(sample.id),
  })
}
