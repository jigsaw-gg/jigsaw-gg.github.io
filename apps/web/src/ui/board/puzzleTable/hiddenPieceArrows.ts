import {
  cameraLimits,
  fitCamera,
  pieceFootprint,
  type Bounds,
  type Camera,
  type Placement,
} from '../../../world/placement/index.ts'
import type { SlideOffset } from './puzzleTableShared.ts'

/** Keep the arrow button fully on the board, clear of the top chrome. */
const EDGE_INSET = 42
const TOP_INSET = 102
const FIT_MARGIN = 48
const VISIBLE_SLOP = 1

export type HiddenPieceEdge = 'left' | 'right' | 'top' | 'bottom'

export interface HiddenPieceArrow {
  key: HiddenPieceEdge
  x: number
  y: number
  dirX: number
  dirY: number
  count: number
  pieceIds: readonly string[]
}

interface HiddenPiece {
  id: string
  edge: HiddenPieceEdge
}

const EDGES: readonly HiddenPieceEdge[] = ['left', 'right', 'top', 'bottom']

const EDGE_DIR: Record<HiddenPieceEdge, { dirX: number; dirY: number }> = {
  left: { dirX: -1, dirY: 0 },
  right: { dirX: 1, dirY: 0 },
  top: { dirX: 0, dirY: -1 },
  bottom: { dirX: 0, dirY: 1 },
}

/**
 * One arrow per viewport edge that has fully hidden pieces.
 * Each arrow stays in the middle of its edge while the board pans or zooms.
 */
export function hiddenPieceArrows(
  camera: Camera,
  viewportW: number,
  viewportH: number,
  placements: readonly Placement[],
  offsets: ReadonlyMap<string, SlideOffset>,
  cellW: number,
  cellH: number,
): HiddenPieceArrow[] {
  if (!(camera.zoom > 0) || viewportW < 2 || viewportH < 2) return []
  const inset = insetRect(viewportW, viewportH)
  const hidden: HiddenPiece[] = []
  for (const piece of placements) {
    const box = placedFootprint(piece, offsets.get(piece.id), cellW, cellH)
    if (footprintVisible(camera, viewportW, viewportH, box)) continue
    const screenX = ((box.minX + box.maxX) / 2) * camera.zoom + camera.x
    const screenY = ((box.minY + box.maxY) / 2) * camera.zoom + camera.y
    hidden.push({
      id: piece.id,
      edge: edgeToward(screenX, screenY, viewportW, viewportH, inset),
    })
  }
  if (hidden.length === 0) return []
  const arrows: HiddenPieceArrow[] = []
  for (const edge of EDGES) {
    const pieceIds = hidden
      .filter((piece) => piece.edge === edge)
      .map((piece) => piece.id)
    if (pieceIds.length === 0) continue
    arrows.push(arrowForEdge(edge, pieceIds, viewportW, viewportH, inset))
  }
  return arrows
}

/** World rectangle currently shown in the viewport. */
export function visibleWorldBounds(
  camera: Camera,
  viewportW: number,
  viewportH: number,
): Bounds {
  const zoom = camera.zoom > 0 ? camera.zoom : 1
  return {
    minX: (0 - camera.x) / zoom,
    minY: (0 - camera.y) / zoom,
    maxX: (viewportW - camera.x) / zoom,
    maxY: (viewportH - camera.y) / zoom,
  }
}

/**
 * Zoom out so the current view and the related hidden pieces both fit.
 * Never zooms in past the camera the player already has.
 */
export function cameraFittingVisibleAndPieces(
  camera: Camera,
  viewportW: number,
  viewportH: number,
  placements: readonly Placement[],
  offsets: ReadonlyMap<string, SlideOffset>,
  cellW: number,
  cellH: number,
  pad: number,
  area: Bounds,
): Camera {
  const bounds = unionBounds(
    visibleWorldBounds(camera, viewportW, viewportH),
    piecesBounds(placements, offsets, cellW, cellH, pad),
  )
  const fitted = fitCamera(viewportW, viewportH, bounds, FIT_MARGIN)
  const limits = cameraLimits(
    viewportW,
    viewportH,
    area,
    Math.min(cellW, cellH),
  )
  const zoom = Math.min(
    camera.zoom,
    Math.max(limits.min, Math.min(limits.max, fitted.zoom)),
  )
  const contentW = Math.max(1, bounds.maxX - bounds.minX)
  const contentH = Math.max(1, bounds.maxY - bounds.minY)
  return {
    zoom,
    x: (viewportW - contentW * zoom) / 2 - bounds.minX * zoom,
    y: (viewportH - contentH * zoom) / 2 - bounds.minY * zoom,
  }
}

function placedFootprint(
  piece: Placement,
  offset: SlideOffset | undefined,
  cellW: number,
  cellH: number,
): Bounds {
  return pieceFootprint(
    {
      x: piece.x + (offset?.x ?? 0),
      y: piece.y + (offset?.y ?? 0),
      rotation: piece.rotation,
    },
    cellW,
    cellH,
  )
}

function footprintVisible(
  camera: Camera,
  viewportW: number,
  viewportH: number,
  box: Bounds,
): boolean {
  const x0 = box.minX * camera.zoom + camera.x
  const y0 = box.minY * camera.zoom + camera.y
  const x1 = box.maxX * camera.zoom + camera.x
  const y1 = box.maxY * camera.zoom + camera.y
  return (
    x1 > -VISIBLE_SLOP &&
    y1 > -VISIBLE_SLOP &&
    x0 < viewportW + VISIBLE_SLOP &&
    y0 < viewportH + VISIBLE_SLOP
  )
}

function piecesBounds(
  placements: readonly Placement[],
  offsets: ReadonlyMap<string, SlideOffset>,
  cellW: number,
  cellH: number,
  pad: number,
): Bounds {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const piece of placements) {
    const box = placedFootprint(piece, offsets.get(piece.id), cellW, cellH)
    minX = Math.min(minX, box.minX - pad)
    minY = Math.min(minY, box.minY - pad)
    maxX = Math.max(maxX, box.maxX + pad)
    maxY = Math.max(maxY, box.maxY + pad)
  }
  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 1, maxY: 1 }
  }
  return { minX, minY, maxX, maxY }
}

function unionBounds(a: Bounds, b: Bounds): Bounds {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  }
}

interface InsetRect {
  left: number
  top: number
  right: number
  bottom: number
}

function insetRect(viewportW: number, viewportH: number): InsetRect {
  const left = Math.min(EDGE_INSET, viewportW / 2 - 1)
  const right = Math.max(viewportW - EDGE_INSET, viewportW / 2 + 1)
  const top = Math.min(TOP_INSET, viewportH / 2 - 1)
  const bottom = Math.max(viewportH - EDGE_INSET, viewportH / 2 + 1)
  return { left, top, right, bottom }
}

function edgeHit(
  cx: number,
  cy: number,
  px: number,
  py: number,
  inset: InsetRect,
): { x: number; y: number } {
  const dx = px - cx
  const dy = py - cy
  if (dx === 0 && dy === 0) return { x: cx, y: inset.top }
  let t = Number.POSITIVE_INFINITY
  if (dx > 0) t = Math.min(t, (inset.right - cx) / dx)
  else if (dx < 0) t = Math.min(t, (inset.left - cx) / dx)
  if (dy > 0) t = Math.min(t, (inset.bottom - cy) / dy)
  else if (dy < 0) t = Math.min(t, (inset.top - cy) / dy)
  if (!Number.isFinite(t) || t < 0) return { x: cx, y: inset.top }
  return {
    x: Math.min(inset.right, Math.max(inset.left, cx + dx * t)),
    y: Math.min(inset.bottom, Math.max(inset.top, cy + dy * t)),
  }
}

function edgeToward(
  screenX: number,
  screenY: number,
  viewportW: number,
  viewportH: number,
  inset: InsetRect,
): HiddenPieceEdge {
  const hit = edgeHit(viewportW / 2, viewportH / 2, screenX, screenY, inset)
  const left = Math.abs(hit.x - inset.left)
  const right = Math.abs(hit.x - inset.right)
  const top = Math.abs(hit.y - inset.top)
  const bottom = Math.abs(hit.y - inset.bottom)
  const nearest = Math.min(left, right, top, bottom)
  if (nearest === left) return 'left'
  if (nearest === right) return 'right'
  if (nearest === top) return 'top'
  return 'bottom'
}

function arrowForEdge(
  edge: HiddenPieceEdge,
  pieceIds: readonly string[],
  viewportW: number,
  viewportH: number,
  inset: InsetRect,
): HiddenPieceArrow {
  const dir = EDGE_DIR[edge]
  let x = viewportW / 2
  let y = viewportH / 2
  if (edge === 'left') x = inset.left
  else if (edge === 'right') x = inset.right
  else if (edge === 'top') y = inset.top
  else y = inset.bottom
  return {
    key: edge,
    x,
    y,
    dirX: dir.dirX,
    dirY: dir.dirY,
    count: pieceIds.length,
    pieceIds,
  }
}
