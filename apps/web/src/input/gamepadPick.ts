import {
  pieceFootprint,
  type Bounds,
  type Camera,
  type Placement,
} from '../world/placement/index.ts'

export interface GroupAnchor {
  group: string
  id: string
}

export function groupAnchors(placements: readonly Placement[]): GroupAnchor[] {
  const best = new Map<string, Placement>()
  for (const piece of placements) {
    const current = best.get(piece.group)
    if (
      !current ||
      piece.y < current.y ||
      (piece.y === current.y && piece.x < current.x) ||
      (piece.y === current.y && piece.x === current.x && piece.id < current.id)
    ) {
      best.set(piece.group, piece)
    }
  }
  return [...best.values()]
    .sort((a, b) => {
      if (a.y !== b.y) return a.y - b.y
      if (a.x !== b.x) return a.x - b.x
      if (a.id < b.id) return -1
      if (a.id > b.id) return 1
      return 0
    })
    .map((piece) => ({ group: piece.group, id: piece.id }))
}

export function cycleAnchor(
  anchors: readonly GroupAnchor[],
  currentGroup: string | null,
  direction: -1 | 1,
): GroupAnchor | null {
  if (anchors.length === 0) return null
  const index =
    currentGroup === null
      ? -1
      : anchors.findIndex((item) => item.group === currentGroup)
  const start = index < 0 ? (direction > 0 ? -1 : 0) : index
  const next = (start + direction + anchors.length) % anchors.length
  return anchors[next] ?? null
}

export type PadDirection = 'left' | 'right' | 'up' | 'down'

interface ScreenPoint {
  x: number
  y: number
}

/** Screen-space center of a group's cell bounds. */
export function groupScreenCenter(
  placements: readonly Placement[],
  group: string,
  cellW: number,
  cellH: number,
  camera: Camera,
): ScreenPoint | null {
  const bounds = groupWorldBounds(placements, group, cellW, cellH)
  if (!bounds || !(camera.zoom > 0)) return null
  const worldX = (bounds.minX + bounds.maxX) / 2
  const worldY = (bounds.minY + bounds.maxY) / 2
  return {
    x: worldX * camera.zoom + camera.x,
    y: worldY * camera.zoom + camera.y,
  }
}

/** Direction unit for screen space (y grows downward). */
export function padDirectionAxis(direction: PadDirection): ScreenPoint {
  if (direction === 'left') return { x: -1, y: 0 }
  if (direction === 'right') return { x: 1, y: 0 }
  if (direction === 'up') return { x: 0, y: -1 }
  return { x: 0, y: 1 }
}

/**
 * Spatial pick among screen points: prefer nearest target ahead in
 * `direction` with small sideways offset (how a player expects D-pad to feel).
 */
export function pickScreenTargetInDirection<T>(
  candidates: readonly { id: T; x: number; y: number }[],
  from: ScreenPoint,
  currentId: T | null,
  direction: PadDirection,
): T | null {
  const axis = padDirectionAxis(direction)
  let best: T | null = null
  let bestScore = Number.POSITIVE_INFINITY
  for (const candidate of candidates) {
    if (currentId !== null && candidate.id === currentId) continue
    const dx = candidate.x - from.x
    const dy = candidate.y - from.y
    const forward = dx * axis.x + dy * axis.y
    if (forward <= 4) continue
    const sideways = Math.abs(dx * axis.y - dy * axis.x)
    const score = forward + (sideways * sideways) / Math.max(forward, 1)
    if (score < bestScore) {
      bestScore = score
      best = candidate.id
    }
  }
  return best
}

/**
 * Pick the group the player would expect for a D-pad press: among groups
 * that lie in that screen direction from the focus, prefer the nearest that
 * is also well aligned (small sideways offset relative to forward distance).
 */
export function pickGroupInDirection(
  placements: readonly Placement[],
  cellW: number,
  cellH: number,
  camera: Camera,
  from: ScreenPoint,
  currentGroup: string | null,
  direction: PadDirection,
): GroupAnchor | null {
  const candidates: { id: GroupAnchor; x: number; y: number }[] = []
  for (const anchor of groupAnchors(placements)) {
    if (anchor.group === currentGroup) continue
    const center = groupScreenCenter(
      placements,
      anchor.group,
      cellW,
      cellH,
      camera,
    )
    if (!center) continue
    candidates.push({ id: anchor, x: center.x, y: center.y })
  }
  return pickScreenTargetInDirection(candidates, from, null, direction)
}

/** Topmost group under a world point (cell hit boxes). Prefer `preferGroup`. */
export function groupAtWorld(
  placements: readonly Placement[],
  worldX: number,
  worldY: number,
  cellW: number,
  cellH: number,
  preferGroup: string | null = null,
): GroupAnchor | null {
  let best: Placement | null = null
  let bestScore = -1
  for (const piece of placements) {
    const box = pieceFootprint(piece, cellW, cellH)
    if (
      worldX < box.minX ||
      worldY < box.minY ||
      worldX >= box.maxX ||
      worldY >= box.maxY
    ) {
      continue
    }
    const score = piece.group === preferGroup ? 2 : 1
    if (!best || score > bestScore) {
      best = piece
      bestScore = score
    }
  }
  return best ? { group: best.group, id: best.id } : null
}

export function groupWorldBounds(
  placements: readonly Placement[],
  group: string,
  cellW: number,
  cellH: number,
): Bounds | null {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  let found = false
  for (const piece of placements) {
    if (piece.group !== group) continue
    found = true
    const box = pieceFootprint(piece, cellW, cellH)
    minX = Math.min(minX, box.minX)
    minY = Math.min(minY, box.minY)
    maxX = Math.max(maxX, box.maxX)
    maxY = Math.max(maxY, box.maxY)
  }
  if (!found) return null
  return { minX, minY, maxX, maxY }
}
