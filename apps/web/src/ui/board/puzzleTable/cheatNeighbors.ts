import type { PieceModel, Point } from '../../../jigsaw/index.ts'
import { pieceId, type Placement } from '../../../world/placement.ts'

/** Grid side of a piece. Arrows point inward at this edge from just outside it. */
export type CheatSide = 'left' | 'right' | 'top' | 'bottom'

const SIDES: readonly { side: CheatSide; dc: number; dr: number }[] = [
  { side: 'right', dc: 1, dr: 0 },
  { side: 'left', dc: -1, dr: 0 },
  { side: 'top', dc: 0, dr: -1 },
  { side: 'bottom', dc: 0, dr: 1 },
]

const OPPOSITE: Record<CheatSide, CheatSide> = {
  left: 'right',
  right: 'left',
  top: 'bottom',
  bottom: 'top',
}

/** One color per hovered-piece side, shared by that piece and its neighbor. */
const SIDE_COLOR: Record<CheatSide, string> = {
  right: '#38bdf8',
  left: '#f472b6',
  top: '#bef264',
  bottom: '#fb923c',
}

export interface PieceShape {
  /** Outline relative to the cell's top-left (placement origin). */
  points: Point[]
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export interface CheatArrow {
  key: string
  color: string
  d: string
}

export function buildPieceShapes(
  pieces: readonly PieceModel[],
  cellW: number,
  cellH: number,
): Map<string, PieceShape> {
  const shapes = new Map<string, PieceShape>()
  for (const piece of pieces) {
    const originX = piece.col * cellW
    const originY = piece.row * cellH
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    const points = piece.points.map((point) => {
      const x = point.x - originX
      const y = point.y - originY
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      return { x, y }
    })
    shapes.set(pieceId(piece.col, piece.row), {
      points,
      minX,
      minY,
      maxX,
      maxY,
    })
  }
  return shapes
}

export function pieceAtPoint(
  worldX: number,
  worldY: number,
  placements: readonly Placement[],
  offsets: ReadonlyMap<string, { x: number; y: number }>,
  shapes: ReadonlyMap<string, PieceShape>,
  /** Higher draws above. Ties break toward later ids (later DOM siblings). */
  rank: (id: string) => number,
  paintOrder: readonly string[],
): string | null {
  const indexOf = new Map(paintOrder.map((id, index) => [id, index]))
  const stacked = placements
    .map((placement) => ({
      placement,
      z: rank(placement.id),
      index: indexOf.get(placement.id) ?? 0,
    }))
    .sort((a, b) => a.z - b.z || a.index - b.index)

  for (let cursor = stacked.length - 1; cursor >= 0; cursor -= 1) {
    const placement = stacked[cursor]?.placement
    if (!placement) continue
    const shape = shapes.get(placement.id)
    if (!shape) continue
    const slide = offsets.get(placement.id)
    const originX = placement.x + (slide?.x ?? 0)
    const originY = placement.y + (slide?.y ?? 0)
    const localX = worldX - originX
    const localY = worldY - originY
    if (
      localX < shape.minX ||
      localY < shape.minY ||
      localX > shape.maxX ||
      localY > shape.maxY
    ) {
      continue
    }
    if (pointInPolygon(shape.points, localX, localY)) return placement.id
  }
  return null
}

/**
 * Arrows for the hovered piece and its orthogonal grid neighbors that are
 * not already joined into the same group. Each pair shares a color. Arrows
 * lie on the piece center lines: left and right on the horizontal through
 * the cell center, top and bottom on the vertical. The tip sits just outside
 * the outline where that line leaves the piece.
 */
export function cheatArrows(
  hoverId: string,
  placements: readonly Placement[],
  offsets: ReadonlyMap<string, { x: number; y: number }>,
  shapes: ReadonlyMap<string, PieceShape>,
  cellW: number,
  cellH: number,
): CheatArrow[] {
  const hover = placements.find((piece) => piece.id === hoverId)
  if (!hover || !(cellW > 0) || !(cellH > 0)) return []
  const byCell = new Map(
    placements.map((piece) => [pieceId(piece.col, piece.row), piece]),
  )
  const span = Math.min(cellW, cellH)
  const length = span * 0.42
  const pad = span * 0.06
  const arrows: CheatArrow[] = []
  for (const { side, dc, dr } of SIDES) {
    const neighbor = byCell.get(pieceId(hover.col + dc, hover.row + dr))
    if (!neighbor || neighbor.group === hover.group) continue
    const color = SIDE_COLOR[side]
    const onHover = makeArrow(
      `${hover.id}:${side}`,
      hover,
      side,
      color,
      offsets,
      shapes.get(hover.id),
      cellW,
      cellH,
      length,
      pad,
    )
    const onNeighbor = makeArrow(
      `${neighbor.id}:${OPPOSITE[side]}`,
      neighbor,
      OPPOSITE[side],
      color,
      offsets,
      shapes.get(neighbor.id),
      cellW,
      cellH,
      length,
      pad,
    )
    if (onHover) arrows.push(onHover)
    if (onNeighbor) arrows.push(onNeighbor)
  }
  return arrows
}

function makeArrow(
  key: string,
  placement: Placement,
  side: CheatSide,
  color: string,
  offsets: ReadonlyMap<string, { x: number; y: number }>,
  shape: PieceShape | undefined,
  cellW: number,
  cellH: number,
  length: number,
  pad: number,
): CheatArrow | null {
  if (!shape) return null
  const slide = offsets.get(placement.id)
  const originX = placement.x + (slide?.x ?? 0)
  const originY = placement.y + (slide?.y ?? 0)
  const centerX = originX + cellW / 2
  const centerY = originY + cellH / 2
  const reach = outlineReach(shape, cellW, cellH, side)
  let tipX = centerX
  let tipY = centerY
  let dirX = 0
  let dirY = 0
  switch (side) {
    case 'right':
      tipX = originX + reach + pad
      dirX = -1
      break
    case 'left':
      tipX = originX + reach - pad
      dirX = 1
      break
    case 'top':
      tipY = originY + reach - pad
      dirY = 1
      break
    case 'bottom':
      tipY = originY + reach + pad
      dirY = -1
      break
  }
  return {
    key,
    color,
    d: arrowPath(tipX, tipY, dirX, dirY, length),
  }
}

/** Where the piece outline crosses the center line, on the outward side. */
function outlineReach(
  shape: PieceShape,
  cellW: number,
  cellH: number,
  side: CheatSide,
): number {
  if (side === 'left' || side === 'right') {
    const xs = axisCrossings(shape.points, 'y', cellH / 2)
    if (xs.length === 0) return side === 'right' ? shape.maxX : shape.minX
    return side === 'right' ? Math.max(...xs) : Math.min(...xs)
  }
  const ys = axisCrossings(shape.points, 'x', cellW / 2)
  if (ys.length === 0) return side === 'bottom' ? shape.maxY : shape.minY
  return side === 'bottom' ? Math.max(...ys) : Math.min(...ys)
}

/** Other-axis coordinates where the outline crosses a horizontal or vertical line. */
function axisCrossings(
  points: readonly Point[],
  fixed: 'x' | 'y',
  at: number,
): number[] {
  const hits: number[] = []
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[j]
    const b = points[i]
    if (!a || !b) continue
    const aFixed = fixed === 'y' ? a.y : a.x
    const bFixed = fixed === 'y' ? b.y : b.x
    const aFree = fixed === 'y' ? a.x : a.y
    const bFree = fixed === 'y' ? b.x : b.y
    if (aFixed === bFixed) {
      if (aFixed === at) hits.push(aFree, bFree)
      continue
    }
    const lo = Math.min(aFixed, bFixed)
    const hi = Math.max(aFixed, bFixed)
    if (at < lo || at > hi) continue
    const t = (at - aFixed) / (bFixed - aFixed)
    hits.push(aFree + t * (bFree - aFree))
  }
  return hits
}

/** Arrowhead at the tip, shaft running opposite `dir` (the inward direction). */
function arrowPath(
  tipX: number,
  tipY: number,
  dirX: number,
  dirY: number,
  length: number,
): string {
  const head = length * 0.46
  const headW = length * 0.36
  const shaftW = length * 0.12
  const px = -dirY
  const py = dirX
  const baseX = tipX - dirX * head
  const baseY = tipY - dirY * head
  const tailX = tipX - dirX * length
  const tailY = tipY - dirY * length
  const pts: Array<[number, number]> = [
    [tipX, tipY],
    [baseX + px * headW, baseY + py * headW],
    [baseX + px * shaftW, baseY + py * shaftW],
    [tailX + px * shaftW, tailY + py * shaftW],
    [tailX - px * shaftW, tailY - py * shaftW],
    [baseX - px * shaftW, baseY - py * shaftW],
    [baseX - px * headW, baseY - py * headW],
  ]
  const body = pts
    .map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`)
    .join(' L ')
  return `M ${body} Z`
}

function pointInPolygon(
  points: readonly Point[],
  x: number,
  y: number,
): boolean {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const pi = points[i]
    const pj = points[j]
    if (!pi || !pj) continue
    const crosses = pi.y > y !== pj.y > y
    if (!crosses) continue
    const xAt = ((pj.x - pi.x) * (y - pi.y)) / (pj.y - pi.y) + pi.x
    if (x < xAt) inside = !inside
  }
  return inside
}
