import { canvasDevicePixelRatio } from '../canvas.ts'
import { stampAtStride } from './downsample.ts'
import { writeAuraField } from './field.ts'
import {
  gridSize,
  initialQuality,
  nextQuality,
  qualityForStride,
  stampPixelCount,
} from './lod.ts'
import type {
  AdaptiveAuraFrame,
  AdaptiveAuraPiecePose,
  AdaptiveAuraStamp,
  AuraQuality,
  PaintScratch,
} from './models.ts'
import { splatPose } from './splat.ts'

export { buildAdaptiveStamps } from './stamps.ts'
export type { AdaptiveColorGrid } from './grid.ts'
export type {
  AdaptiveAuraFrame,
  AdaptiveAuraPiecePose,
  AdaptiveAuraStamp,
} from './models.ts'

const scratches = new WeakMap<HTMLCanvasElement, PaintScratch>()
const MAX_BITMAP_SIDE = 2048

/**
 * Crossfade piece halos onto one canvas. Overlapping auras average by alpha
 * so neighboring pieces blend instead of stacking.
 */
export function paintAdaptiveAuras(
  canvas: HTMLCanvasElement,
  frame: AdaptiveAuraFrame,
  blockSize: number,
  cellW: number,
  cellH: number,
  stamps: readonly AdaptiveAuraStamp[],
  poses: readonly AdaptiveAuraPiecePose[],
): void {
  const started = performance.now()
  const dpr = canvasDevicePixelRatio()
  const cssW = Math.max(1, frame.maxX - frame.minX)
  const cssH = Math.max(1, frame.maxY - frame.minY)
  const bitmapScale = Math.min(dpr, MAX_BITMAP_SIDE / Math.max(cssW, cssH))
  const bitmapW = Math.max(1, Math.round(cssW * bitmapScale))
  const bitmapH = Math.max(1, Math.round(cssH * bitmapScale))
  if (canvas.width !== bitmapW || canvas.height !== bitmapH) {
    canvas.width = bitmapW
    canvas.height = bitmapH
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const srcBlock = Math.max(1, blockSize)
  const floor = initialQuality(cssW, cssH, srcBlock, stampPixelCount(stamps))
  const previous = scratches.get(canvas)
  const moving = posesMoved(previous, poses)
  const quality = previous?.quality ?? floor
  const stride = Math.max(quality.stride, floor.stride)
  const paintQuality: AuraQuality = qualityForStride(
    stride,
    quality.bilinear && !moving && stride === 1,
  )
  const paintBlock = srcBlock * paintQuality.stride
  const { gridW, gridH } = gridSize(cssW, cssH, paintBlock)
  const paint = scratchFor(
    canvas,
    gridW,
    gridH,
    bitmapW,
    bitmapH,
    paintBlock,
    srcBlock,
    paintQuality,
  )
  if (!paint) return

  const pixel = srcBlock * paintQuality.stride
  const poseByKey = new Map<string, AdaptiveAuraPiecePose>()
  for (const pose of poses) poseByKey.set(`${pose.col}:${pose.row}`, pose)
  const byKey = new Map<string, AdaptiveAuraStamp>()
  paint.accR.fill(0)
  paint.accG.fill(0)
  paint.accB.fill(0)
  paint.accA.fill(0)
  for (const stamp of stamps) {
    byKey.set(`${stamp.col}:${stamp.row}`, stamp)
    const pose = poseByKey.get(`${stamp.col}:${stamp.row}`)
    if (!pose) continue
    splatPose(
      stampAtStride(stamp, paintQuality.stride),
      pose,
      cellW,
      cellH,
      frame,
      srcBlock,
      pixel,
      paintBlock,
      gridW,
      gridH,
      paint,
      paintQuality.bilinear,
    )
  }

  paint.stamps = stamps
  rememberPoses(paint.lastPoses, poses)
  writeAuraField(frame, paintBlock, cellW, cellH, byKey, poses, paint)

  paint.scratchCtx.putImageData(paint.field, 0, 0)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, bitmapW, bitmapH)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = paintQuality.stride === 1 ? 'high' : 'medium'
  ctx.drawImage(paint.scratch, 0, 0, bitmapW, bitmapH)

  const elapsed = performance.now() - started
  const adjusted = nextQuality(
    paintQuality,
    floor,
    elapsed,
    moving,
    paint.cheapFrames,
  )
  paint.quality = adjusted.quality
  paint.cheapFrames = adjusted.cheapFrames
  paint.lastPaintMs = elapsed
}

function posesMoved(
  paint: PaintScratch | undefined,
  poses: readonly AdaptiveAuraPiecePose[],
): boolean {
  if (!paint || paint.lastPoses.size === 0) return true
  if (paint.lastPoses.size !== poses.length) return true
  for (const pose of poses) {
    const prev = paint.lastPoses.get(`${pose.col}:${pose.row}`)
    if (!prev || prev.x !== pose.x || prev.y !== pose.y) return true
  }
  return false
}

function rememberPoses(
  lastPoses: Map<string, AdaptiveAuraPiecePose>,
  poses: readonly AdaptiveAuraPiecePose[],
): void {
  lastPoses.clear()
  for (const pose of poses) {
    lastPoses.set(`${pose.col}:${pose.row}`, pose)
  }
}

function scratchFor(
  canvas: HTMLCanvasElement,
  gridW: number,
  gridH: number,
  bitmapW: number,
  bitmapH: number,
  paintBlock: number,
  srcBlock: number,
  quality: AuraQuality,
): PaintScratch | null {
  const current = scratches.get(canvas)
  const coarseW = Math.ceil((gridW - 1) / quality.broadStep) + 1
  const coarseH = Math.ceil((gridH - 1) / quality.broadStep) + 1
  if (
    current &&
    current.gridW === gridW &&
    current.gridH === gridH &&
    current.bitmapW === bitmapW &&
    current.bitmapH === bitmapH &&
    current.paintBlock === paintBlock &&
    current.broadStep === quality.broadStep
  ) {
    return current
  }
  const scratch = current?.scratch ?? document.createElement('canvas')
  scratch.width = gridW
  scratch.height = gridH
  const scratchCtx = scratch.getContext('2d')
  if (!scratchCtx) return null
  const next: PaintScratch = {
    gridW,
    gridH,
    bitmapW,
    bitmapH,
    paintBlock,
    srcBlock,
    accR: new Float32Array(gridW * gridH),
    accG: new Float32Array(gridW * gridH),
    accB: new Float32Array(gridW * gridH),
    accA: new Float32Array(gridW * gridH),
    field: scratchCtx.createImageData(gridW, gridH),
    scratch,
    scratchCtx,
    lastPoses: current?.lastPoses ?? new Map(),
    stamps: null,
    coarseW,
    coarseH,
    broadStep: quality.broadStep,
    broadR: new Float32Array(coarseW * coarseH),
    broadG: new Float32Array(coarseW * coarseH),
    broadB: new Float32Array(coarseW * coarseH),
    broadA: new Float32Array(coarseW * coarseH),
    quality: current?.quality ?? quality,
    lastPaintMs: current?.lastPaintMs ?? 0,
    cheapFrames: current?.cheapFrames ?? 0,
  }
  scratches.set(canvas, next)
  return next
}
