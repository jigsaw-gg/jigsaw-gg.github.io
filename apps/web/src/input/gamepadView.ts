import {
  fitCamera,
  pieceFootprint,
  zoomCamera,
  type Bounds,
  type Camera,
  type Placement,
} from '../world/placement/index.ts'

/** Full stick places the point of interest this many viewports from the group. */
export const LOOK_VIEWPORTS = 1.5
/** Screen pixels per second at full left-stick deflection. */
export const PIECE_SPEED_PX = 700
/** Viewport pixels per second for the hover pointer (unselected). */
export const POINTER_SPEED_PX = 900
/** Viewport pixels per second for right-stick pan (unselected). */
export const PAN_SPEED_PX = 900
/** Natural log of zoom per second at a full trigger. */
export const TRIGGER_ZOOM_PER_SEC = 0.7
export const VIEW_MARGIN = 32

export type { GroupAnchor, PadDirection } from './gamepadPick.ts'
export {
  cycleAnchor,
  groupAnchors,
  groupAtWorld,
  groupScreenCenter,
  groupWorldBounds,
  padDirectionAxis,
  pickGroupInDirection,
  pickScreenTargetInDirection,
} from './gamepadPick.ts'

export function piecesVisible(
  camera: Camera,
  viewportW: number,
  viewportH: number,
  placements: readonly Placement[],
  cellW: number,
  cellH: number,
  slop = 1.5,
): boolean {
  if (!(camera.zoom > 0) || placements.length === 0) return false
  for (const piece of placements) {
    const box = pieceFootprint(piece, cellW, cellH)
    const x0 = box.minX * camera.zoom + camera.x
    const y0 = box.minY * camera.zoom + camera.y
    const x1 = box.maxX * camera.zoom + camera.x
    const y1 = box.maxY * camera.zoom + camera.y
    if (
      x0 < -slop ||
      y0 < -slop ||
      x1 > viewportW + slop ||
      y1 > viewportH + slop
    ) {
      return false
    }
  }
  return true
}

export function boundsVisible(
  camera: Camera,
  viewportW: number,
  viewportH: number,
  bounds: Bounds,
  slop = 1.5,
): boolean {
  if (!(camera.zoom > 0)) return false
  const x0 = bounds.minX * camera.zoom + camera.x
  const y0 = bounds.minY * camera.zoom + camera.y
  const x1 = bounds.maxX * camera.zoom + camera.x
  const y1 = bounds.maxY * camera.zoom + camera.y
  return (
    x0 >= -slop &&
    y0 >= -slop &&
    x1 <= viewportW + slop &&
    y1 <= viewportH + slop
  )
}

/** World offset of the point of interest from the selected group center. */
export function lookOffset(
  stickX: number,
  stickY: number,
  viewportW: number,
  viewportH: number,
  zoom: number,
): { x: number; y: number } {
  const safe = Math.max(zoom, 0.0001)
  return {
    x: (stickX * LOOK_VIEWPORTS * viewportW) / safe,
    y: (stickY * LOOK_VIEWPORTS * viewportH) / safe,
  }
}

/**
 * Shift the follow camera toward the point of interest. Zoom out, only as
 * far as needed, when the group and that point no longer fit together.
 * A zero offset returns the follow camera unchanged.
 */
export function cameraWithInterest(
  follow: Camera,
  piece: Bounds,
  offsetX: number,
  offsetY: number,
  viewportW: number,
  viewportH: number,
  minZoom: number,
  margin = VIEW_MARGIN,
): Camera {
  const zoomFloor = Math.max(minZoom, 0.0001)
  const centerX = (piece.minX + piece.maxX) / 2
  const centerY = (piece.minY + piece.maxY) / 2
  const poiX = centerX + offsetX
  const poiY = centerY + offsetY
  const union: Bounds = {
    minX: Math.min(piece.minX, poiX),
    minY: Math.min(piece.minY, poiY),
    maxX: Math.max(piece.maxX, poiX),
    maxY: Math.max(piece.maxY, poiY),
  }
  const fitted = fitCamera(viewportW, viewportH, union, margin).zoom
  const shifted: Camera = {
    zoom: follow.zoom,
    x: follow.x - offsetX * follow.zoom,
    y: follow.y - offsetY * follow.zoom,
  }
  if (fitted < zoomFloor) {
    return shiftInside(
      follow,
      piece,
      offsetX,
      offsetY,
      viewportW,
      viewportH,
      zoomFloor,
      margin,
    )
  }
  const zoom = Math.max(zoomFloor, Math.min(follow.zoom, fitted))
  return clampCamera(shifted, union, zoom, viewportW, viewportH, margin)
}

function shiftInside(
  follow: Camera,
  piece: Bounds,
  offsetX: number,
  offsetY: number,
  viewportW: number,
  viewportH: number,
  zoomFloor: number,
  margin: number,
): Camera {
  const centerX = (piece.minX + piece.maxX) / 2
  const centerY = (piece.minY + piece.maxY) / 2
  const screenX = centerX * follow.zoom + follow.x
  const screenY = centerY * follow.zoom + follow.y
  const based = zoomCamera(
    follow,
    screenX,
    screenY,
    zoomFloor / Math.max(follow.zoom, 0.0001),
    zoomFloor,
    Math.max(zoomFloor, follow.zoom),
  )
  return clampCamera(
    {
      zoom: zoomFloor,
      x: based.x - offsetX * zoomFloor,
      y: based.y - offsetY * zoomFloor,
    },
    piece,
    zoomFloor,
    viewportW,
    viewportH,
    margin,
  )
}

function clampCamera(
  preferred: Camera,
  bounds: Bounds,
  zoom: number,
  viewportW: number,
  viewportH: number,
  margin: number,
): Camera {
  const centerX = (bounds.minX + bounds.maxX) / 2
  const centerY = (bounds.minY + bounds.maxY) / 2
  const screenX = centerX * preferred.zoom + preferred.x
  const screenY = centerY * preferred.zoom + preferred.y
  const rangeX = axisRange(bounds.minX, bounds.maxX, zoom, viewportW, margin)
  const rangeY = axisRange(bounds.minY, bounds.maxY, zoom, viewportH, margin)
  return {
    zoom,
    x: clamp(screenX - centerX * zoom, rangeX.min, rangeX.max),
    y: clamp(screenY - centerY * zoom, rangeY.min, rangeY.max),
  }
}

function axisRange(
  min: number,
  max: number,
  zoom: number,
  viewport: number,
  margin: number,
): { min: number; max: number } {
  const lower = margin - min * zoom
  const upper = viewport - margin - max * zoom
  if (lower <= upper) return { min: lower, max: upper }
  const mid = (lower + upper) / 2
  return { min: mid, max: mid }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
