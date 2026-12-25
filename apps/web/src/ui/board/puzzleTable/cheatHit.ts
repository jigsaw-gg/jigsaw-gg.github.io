import type { PieceModel, Point } from '../../../jigsaw/index.ts'
import {
  pieceId,
  turnAboutCell,
  type Placement,
} from '../../../world/placement/index.ts'

export interface PieceShape {
  /** Outline relative to the cell's top-left (placement origin). */
  points: Point[]
  minX: number
  minY: number
  maxX: number
  maxY: number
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
  cellW: number,
  cellH: number,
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
    const upright = turnAboutCell(
      worldX - originX,
      worldY - originY,
      cellW,
      cellH,
      4 - placement.rotation,
    )
    if (
      upright.x < shape.minX ||
      upright.y < shape.minY ||
      upright.x > shape.maxX ||
      upright.y > shape.maxY
    ) {
      continue
    }
    if (pointInPolygon(shape.points, upright.x, upright.y)) return placement.id
  }
  return null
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
