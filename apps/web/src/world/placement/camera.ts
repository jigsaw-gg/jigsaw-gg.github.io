import { pieceFootprint } from './rotation.ts'
import type { Bounds, Camera, Placement } from './types.ts'

/** Minimum table size relative to the scattered piece field, on each axis. */
const TABLE_MIN_SPAN = 2
const TABLE_RATIO = 16 / 9

export function playArea(playW: number, playH: number): Bounds {
  const neededW = Math.max(1, playW) * TABLE_MIN_SPAN
  const neededH = Math.max(1, playH) * TABLE_MIN_SPAN
  const width =
    neededW / neededH > TABLE_RATIO ? neededW : neededH * TABLE_RATIO
  const height = width / TABLE_RATIO
  const minX = (playW - width) / 2
  const minY = (playH - height) / 2
  return { minX, minY, maxX: minX + width, maxY: minY + height }
}

const FIT_MARGIN = 64

export function pieceBounds(
  placements: Placement[],
  cellW: number,
  cellH: number,
  pad: number,
): Bounds {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const piece of placements) {
    const box = pieceFootprint(piece, cellW, cellH)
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

export function fitCamera(
  viewportW: number,
  viewportH: number,
  bounds: Bounds,
  margin = FIT_MARGIN,
): Camera {
  const contentW = Math.max(1, bounds.maxX - bounds.minX)
  const contentH = Math.max(1, bounds.maxY - bounds.minY)
  const availW = Math.max(1, viewportW - margin * 2)
  const availH = Math.max(1, viewportH - margin * 2)
  const zoom = Math.min(availW / contentW, availH / contentH)
  return {
    zoom,
    x: (viewportW - contentW * zoom) / 2 - bounds.minX * zoom,
    y: (viewportH - contentH * zoom) / 2 - bounds.minY * zoom,
  }
}

export function cameraLimits(
  viewportW: number,
  viewportH: number,
  bounds: Bounds,
  pieceSize: number,
): { min: number; max: number } {
  const fit = Math.max(fitCamera(viewportW, viewportH, bounds).zoom, 0.0001)
  const close = (Math.min(viewportW, viewportH) * 0.72) / Math.max(pieceSize, 1)
  return { min: fit * 0.4, max: Math.max(fit * 1.05, close) }
}

export function zoomCamera(
  camera: Camera,
  cursorX: number,
  cursorY: number,
  factor: number,
  minZoom: number,
  maxZoom: number,
): Camera {
  const zoom = Math.min(maxZoom, Math.max(minZoom, camera.zoom * factor))
  const worldX = (cursorX - camera.x) / camera.zoom
  const worldY = (cursorY - camera.y) / camera.zoom
  return {
    zoom,
    x: cursorX - worldX * zoom,
    y: cursorY - worldY * zoom,
  }
}
