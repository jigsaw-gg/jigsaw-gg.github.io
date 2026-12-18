import { canvasDevicePixelRatio } from '../canvas.ts'
import { writeAuraField } from './field.ts'
import type {
  AdaptiveAuraFrame,
  AdaptiveAuraPiecePose,
  AdaptiveAuraStamp,
  PaintScratch,
} from './models.ts'
import { splatPose } from './splat.ts'

export type {
  AdaptiveAuraFrame,
  AdaptiveAuraPiecePose,
  AdaptiveAuraStamp,
} from './models.ts'

const scratches = new WeakMap<HTMLCanvasElement, PaintScratch>()
const REBUILD_EVERY = 45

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
  const dpr = canvasDevicePixelRatio()
  const cssW = Math.max(1, frame.maxX - frame.minX)
  const cssH = Math.max(1, frame.maxY - frame.minY)
  const bitmapW = Math.max(1, Math.round(cssW * dpr))
  const bitmapH = Math.max(1, Math.round(cssH * dpr))
  if (canvas.width !== bitmapW || canvas.height !== bitmapH) {
    canvas.width = bitmapW
    canvas.height = bitmapH
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, bitmapW, bitmapH)

  const block = Math.max(1, blockSize)
  const gridW = Math.max(1, Math.ceil(cssW / block))
  const gridH = Math.max(1, Math.ceil(cssH / block))
  const paint = scratchFor(canvas, gridW, gridH, bitmapW, bitmapH)
  if (!paint) return
  const byKey = new Map<string, AdaptiveAuraStamp>()
  for (const stamp of stamps) byKey.set(`${stamp.col}:${stamp.row}`, stamp)

  let moved = 0
  if (paint.stamps === stamps && paint.lastPoses.size > 0) {
    for (const pose of poses) {
      const prev = paint.lastPoses.get(`${pose.col}:${pose.row}`)
      if (!prev || prev.x !== pose.x || prev.y !== pose.y) moved += 1
    }
  }
  const reuse =
    paint.stamps === stamps &&
    paint.lastPoses.size > 0 &&
    paint.incremental < REBUILD_EVERY &&
    moved * 2 <= poses.length
  if (reuse) {
    paint.incremental += 1
    for (const pose of poses) {
      const key = `${pose.col}:${pose.row}`
      const prev = paint.lastPoses.get(key)
      const stamp = byKey.get(key)
      if (!stamp) continue
      if (prev && prev.x === pose.x && prev.y === pose.y) continue
      if (prev) {
        splatPose(
          stamp,
          prev,
          cellW,
          cellH,
          frame,
          block,
          gridW,
          gridH,
          paint,
          -1,
        )
      }
      splatPose(stamp, pose, cellW, cellH, frame, block, gridW, gridH, paint, 1)
    }
  } else {
    paint.accR.fill(0)
    paint.accG.fill(0)
    paint.accB.fill(0)
    paint.accA.fill(0)
    paint.incremental = 0
    for (const pose of poses) {
      const stamp = byKey.get(`${pose.col}:${pose.row}`)
      if (!stamp) continue
      splatPose(stamp, pose, cellW, cellH, frame, block, gridW, gridH, paint, 1)
    }
  }

  paint.stamps = stamps
  paint.lastPoses = new Map(
    poses.map((pose) => [`${pose.col}:${pose.row}`, pose]),
  )

  writeAuraField(frame, block, cellW, cellH, gridW, gridH, byKey, poses, paint)

  paint.scratchCtx.putImageData(paint.field, 0, 0)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(paint.scratch, 0, 0, bitmapW, bitmapH)
}

function scratchFor(
  canvas: HTMLCanvasElement,
  gridW: number,
  gridH: number,
  bitmapW: number,
  bitmapH: number,
): PaintScratch | null {
  const current = scratches.get(canvas)
  if (
    current &&
    current.gridW === gridW &&
    current.gridH === gridH &&
    current.bitmapW === bitmapW &&
    current.bitmapH === bitmapH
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
    accR: new Float32Array(gridW * gridH),
    accG: new Float32Array(gridW * gridH),
    accB: new Float32Array(gridW * gridH),
    accA: new Float32Array(gridW * gridH),
    field: scratchCtx.createImageData(gridW, gridH),
    scratch,
    scratchCtx,
    lastPoses: new Map(),
    stamps: null,
    incremental: 0,
  }
  scratches.set(canvas, next)
  return next
}
