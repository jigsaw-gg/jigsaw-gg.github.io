import { event } from '../../otel/index.ts'
import { fittedOffset, pieceFootprint } from './rotation.ts'
import { pieceId, type Bounds, type NearPair, type Placement } from './types.ts'

const HIGHLIGHT_FRACTION = 0.1
const SNAP_FRACTION = 0.05
const HIGHLIGHT_MIN_PX = 5
const ALIGNED = 0.5

const SIDES = [
  { dc: 1, dr: 0 },
  { dc: -1, dr: 0 },
  { dc: 0, dr: 1 },
  { dc: 0, dr: -1 },
] as const

export function approachLimits(
  pieceSize: number,
  scale: number,
): { highlight: number; snap: number } {
  const safe = scale > 0 && Number.isFinite(scale) ? scale : 1
  return {
    highlight: Math.max(
      pieceSize * HIGHLIGHT_FRACTION,
      HIGHLIGHT_MIN_PX / safe,
    ),
    snap: pieceSize * SNAP_FRACTION,
  }
}

export function clampGroup(
  placements: Placement[],
  group: string,
  anchorId: string,
  x: number,
  y: number,
  cellW: number,
  cellH: number,
  pad: number,
  area: Bounds,
): { x: number; y: number } {
  const anchor = placements.find((piece) => piece.id === anchorId)
  if (!anchor || anchor.group !== group) return { x, y }
  let minDx = Number.NEGATIVE_INFINITY
  let maxDx = Number.POSITIVE_INFINITY
  let minDy = Number.NEGATIVE_INFINITY
  let maxDy = Number.POSITIVE_INFINITY
  for (const piece of placements) {
    if (piece.group !== group) continue
    const box = pieceFootprint(piece, cellW, cellH)
    minDx = Math.max(minDx, area.minX + pad - box.minX)
    maxDx = Math.min(maxDx, area.maxX - pad - box.maxX)
    minDy = Math.max(minDy, area.minY + pad - box.minY)
    maxDy = Math.min(maxDy, area.maxY - pad - box.maxY)
  }
  const dx = x - anchor.x
  const dy = y - anchor.y
  return {
    x: anchor.x + (minDx > maxDx ? 0 : Math.min(maxDx, Math.max(minDx, dx))),
    y: anchor.y + (minDy > maxDy ? 0 : Math.min(maxDy, Math.max(minDy, dy))),
  }
}

export function moveGroup(
  placements: Placement[],
  group: string,
  anchorId: string,
  x: number,
  y: number,
): Placement[] {
  const anchor = placements.find((piece) => piece.id === anchorId)
  if (!anchor || anchor.group !== group) return placements
  const dx = x - anchor.x
  const dy = y - anchor.y
  if (dx === 0 && dy === 0) return placements
  return placements.map((piece) =>
    piece.group === group
      ? { ...piece, x: piece.x + dx, y: piece.y + dy }
      : piece,
  )
}

interface Approach {
  pieceId: string
  neighborId: string
  neighborGroup: string
  distance: number
  dx: number
  dy: number
}

function approaches(
  placements: Placement[],
  group: string,
  cellW: number,
  cellH: number,
): Approach[] {
  const byId = new Map(placements.map((piece) => [piece.id, piece]))
  const found: Approach[] = []
  for (const piece of placements) {
    if (piece.group !== group) continue
    for (const side of SIDES) {
      const neighbor = byId.get(
        pieceId(piece.col + side.dc, piece.row + side.dr),
      )
      if (!neighbor || neighbor.group === group) continue
      // Pieces fit only when they are turned the same way.
      if (neighbor.rotation !== piece.rotation) continue
      const fit = fittedOffset(side.dc, side.dr, cellW, cellH, piece.rotation)
      const dx = neighbor.x - fit.x - piece.x
      const dy = neighbor.y - fit.y - piece.y
      found.push({
        pieceId: piece.id,
        neighborId: neighbor.id,
        neighborGroup: neighbor.group,
        distance: Math.hypot(dx, dy),
        dx,
        dy,
      })
    }
  }
  found.sort((left, right) => left.distance - right.distance)
  return found
}

function collectPieceIds(
  pending: readonly Approach[],
  limit: number,
  neighborGroup?: string,
): string[] {
  const pieceIds: string[] = []
  const seen = new Set<string>()
  for (const item of pending) {
    if (item.distance >= limit) break
    if (neighborGroup !== undefined && item.neighborGroup !== neighborGroup) {
      continue
    }
    if (!seen.has(item.pieceId)) {
      seen.add(item.pieceId)
      pieceIds.push(item.pieceId)
    }
    if (!seen.has(item.neighborId)) {
      seen.add(item.neighborId)
      pieceIds.push(item.neighborId)
    }
  }
  return pieceIds
}

function nearFromApproaches(
  pending: readonly Approach[],
  highlight: number,
): NearPair | null {
  const pieceIds = collectPieceIds(pending, highlight)
  return pieceIds.length > 0 ? { pieceIds } : null
}

/** True when every piece shares one group and is upright (rotation 0). */
export function isPuzzleComplete(placements: readonly Placement[]): boolean {
  if (placements.length === 0) return false
  const group = placements[0]?.group
  if (group === undefined) return false
  return placements.every(
    (piece) => piece.group === group && piece.rotation % 4 === 0,
  )
}

export function pullToNeighbors(
  placements: Placement[],
  group: string,
  cellW: number,
  cellH: number,
  highlight: number,
  snap: number,
  fixedGroup: string | null = null,
): {
  placements: Placement[]
  near: NearPair | null
  snapped: boolean
  /** Pieces whose edges met on this snap. Empty when nothing joined. */
  joinedIds: readonly string[]
} {
  let current = placements
  let snapped = false
  let moved = false
  const joinedIds: string[] = []
  const joinedSeen = new Set<string>()
  // Surviving id is the neighbor's: matches MergeGroups (moving → target) so
  // reportDrag sees groupChanged and sends the merge RPC.
  let activeGroup = group
  for (let guard = 0; guard < current.length; guard += 1) {
    // The locked edge does not move to meet a neighbor. Once the dragged
    // piece has joined it, further pulls would slide the whole frame.
    if (fixedGroup !== null && activeGroup === fixedGroup) {
      return {
        placements: current,
        near: null,
        snapped,
        joinedIds,
      }
    }
    const pending = approaches(current, activeGroup, cellW, cellH)
    const best = pending.find(
      (item) => item.distance < snap && (!moved || item.distance < ALIGNED),
    )
    if (!best) {
      return {
        placements: current,
        near: nearFromApproaches(pending, highlight),
        snapped,
        joinedIds,
      }
    }
    if (!moved) {
      current = current.map((piece) =>
        piece.group === activeGroup
          ? { ...piece, x: piece.x + best.dx, y: piece.y + best.dy }
          : piece,
      )
      moved = true
    }
    const movingGroup = activeGroup
    const targetGroup = best.neighborGroup
    // After the aligning shift, only edges that actually meet belong to the
    // join. `snap` is wide enough to catch nearby pieces that are not flush.
    for (const id of collectPieceIds(
      approaches(current, movingGroup, cellW, cellH),
      ALIGNED,
      targetGroup,
    )) {
      if (joinedSeen.has(id)) continue
      joinedSeen.add(id)
      joinedIds.push(id)
    }
    current = current.map((piece) =>
      piece.group === movingGroup ? { ...piece, group: targetGroup } : piece,
    )
    activeGroup = targetGroup
    snapped = true
    event('piece-logic', 'puzzle_group_merge', {
      group: targetGroup,
      neighborGroup: movingGroup,
    })
  }
  return { placements: current, near: null, snapped, joinedIds }
}
