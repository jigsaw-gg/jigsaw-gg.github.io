import type { AuraQuality } from './models.ts'

/** Keep one aura paint inside a 30 fps frame with room for pieces and input. */
export const AURA_BUDGET_MS = 12
const REFINE_MS = 5
const MAX_STRIDE = 6
const TARGET_CELLS = 96_000
const TARGET_STAMP_PIXELS = 220_000

export function gridSize(
  cssW: number,
  cssH: number,
  paintBlock: number,
): { gridW: number; gridH: number; cells: number } {
  const gridW = Math.max(1, Math.ceil(cssW / paintBlock))
  const gridH = Math.max(1, Math.ceil(cssH / paintBlock))
  return { gridW, gridH, cells: gridW * gridH }
}

export function stampPixelCount(
  stamps: readonly { width: number; height: number }[],
): number {
  let pixels = 0
  for (const stamp of stamps) pixels += stamp.width * stamp.height
  return pixels
}

export function initialQuality(
  cssW: number,
  cssH: number,
  srcBlock: number,
  stampPixels: number,
): AuraQuality {
  let stride = 1
  while (
    stride < MAX_STRIDE &&
    (gridSize(cssW, cssH, srcBlock * stride).cells > TARGET_CELLS ||
      stampPixels / (stride * stride) > TARGET_STAMP_PIXELS)
  ) {
    stride += 1
  }
  return qualityForStride(stride, false)
}

export function qualityForStride(
  stride: number,
  bilinear: boolean,
): AuraQuality {
  const next = Math.max(1, Math.min(MAX_STRIDE, stride))
  return {
    stride: next,
    bilinear: bilinear && next === 1,
    broadStep: next >= 3 ? 16 : 8,
  }
}

export function nextQuality(
  current: AuraQuality,
  floor: AuraQuality,
  lastPaintMs: number,
  moving: boolean,
  cheapFrames: number,
): { quality: AuraQuality; cheapFrames: number } {
  if (lastPaintMs > AURA_BUDGET_MS) {
    return {
      quality: qualityForStride(current.stride + 1, false),
      cheapFrames: 0,
    }
  }
  if (moving) {
    return {
      quality: qualityForStride(current.stride, false),
      cheapFrames: 0,
    }
  }
  const cheap = lastPaintMs > 0 && lastPaintMs < REFINE_MS ? cheapFrames + 1 : 0
  if (cheap >= 8 && current.stride > floor.stride) {
    return {
      quality: qualityForStride(current.stride - 1, current.stride - 1 === 1),
      cheapFrames: 0,
    }
  }
  const bilinear = current.stride === 1 && lastPaintMs < AURA_BUDGET_MS
  return {
    quality: qualityForStride(current.stride, bilinear),
    cheapFrames: cheap,
  }
}
