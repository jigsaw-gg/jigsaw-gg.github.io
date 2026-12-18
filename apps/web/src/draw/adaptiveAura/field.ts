import type {
  AdaptiveAuraFrame,
  AdaptiveAuraPiecePose,
  AdaptiveAuraStamp,
  PaintScratch,
} from './models.ts'

type HaloMean = { x: number; y: number; r: number; g: number; b: number }

const stampMeans = new WeakMap<
  AdaptiveAuraStamp,
  { r: number; g: number; b: number } | null
>()
const BROAD_STEP = 8

/**
 * The stamp fade ends inside the table. Continue each piece's color to the
 * table border so the scatter box is not a hard edge.
 */
export function writeAuraField(
  frame: AdaptiveAuraFrame,
  block: number,
  cellW: number,
  cellH: number,
  gridW: number,
  gridH: number,
  stamps: ReadonlyMap<string, AdaptiveAuraStamp>,
  poses: readonly AdaptiveAuraPiecePose[],
  paint: PaintScratch,
): void {
  const accR = paint.accR
  const accG = paint.accG
  const accB = paint.accB
  const accA = paint.accA
  const field = paint.field.data
  const pieces: HaloMean[] = []
  for (const pose of poses) {
    const stamp = stamps.get(`${pose.col}:${pose.row}`)
    if (!stamp) continue
    const mean = meanStampColor(stamp)
    if (!mean) continue
    pieces.push({
      x: pose.x + cellW / 2,
      y: pose.y + cellH / 2,
      r: mean.r,
      g: mean.g,
      b: mean.b,
    })
  }
  const temperature = Math.max(cellW, cellH) * 1.6
  const coarseW = Math.ceil((gridW - 1) / BROAD_STEP) + 1
  const coarseH = Math.ceil((gridH - 1) / BROAD_STEP) + 1
  const broadR = new Float32Array(coarseW * coarseH)
  const broadG = new Float32Array(coarseW * coarseH)
  const broadB = new Float32Array(coarseW * coarseH)
  const broadA = new Float32Array(coarseW * coarseH)
  if (pieces.length > 0) {
    for (let cy = 0; cy < coarseH; cy += 1) {
      const y = Math.min(gridH - 1, cy * BROAD_STEP)
      const worldY = frame.minY + (y + 0.5) * block
      for (let cx = 0; cx < coarseW; cx += 1) {
        const x = Math.min(gridW - 1, cx * BROAD_STEP)
        const worldX = frame.minX + (x + 0.5) * block
        let red = 0
        let green = 0
        let blue = 0
        let weightSum = 0
        let nearest = Number.POSITIVE_INFINITY
        for (const piece of pieces) {
          const dist = Math.hypot(worldX - piece.x, worldY - piece.y)
          const weight = Math.exp(-dist / temperature)
          red += piece.r * weight
          green += piece.g * weight
          blue += piece.b * weight
          weightSum += weight
          if (dist < nearest) nearest = dist
        }
        const index = cy * coarseW + cx
        if (weightSum <= 0) continue
        broadR[index] = red / weightSum
        broadG[index] = green / weightSum
        broadB[index] = blue / weightSum
        broadA[index] = Math.max(0.42, Math.exp(-nearest / (temperature * 4)))
      }
    }
  }

  for (let y = 0; y < gridH; y += 1) {
    const gy = y / BROAD_STEP
    const y0 = Math.min(coarseH - 1, Math.floor(gy))
    const y1 = Math.min(coarseH - 1, y0 + 1)
    const ty = gy - y0
    const wy0 = 1 - ty
    for (let x = 0; x < gridW; x += 1) {
      const index = y * gridW + x
      const detailA = Math.max(0, accA[index] ?? 0)
      const coverage = Math.min(1, detailA)
      const o = index * 4
      let outR = 0
      let outG = 0
      let outB = 0
      let outA = 0
      if (coverage >= 0.92 || pieces.length === 0) {
        if (detailA > 1e-4) {
          outR = (accR[index] ?? 0) / detailA
          outG = (accG[index] ?? 0) / detailA
          outB = (accB[index] ?? 0) / detailA
          outA = Math.min(1, detailA)
        }
      } else {
        const gx = x / BROAD_STEP
        const x0 = Math.min(coarseW - 1, Math.floor(gx))
        const x1 = Math.min(coarseW - 1, x0 + 1)
        const tx = gx - x0
        const wx0 = 1 - tx
        const i00 = y0 * coarseW + x0
        const i10 = y0 * coarseW + x1
        const i01 = y1 * coarseW + x0
        const i11 = y1 * coarseW + x1
        const w00 = wx0 * wy0
        const w10 = tx * wy0
        const w01 = wx0 * ty
        const w11 = tx * ty
        const addA =
          ((broadA[i00] ?? 0) * w00 +
            (broadA[i10] ?? 0) * w10 +
            (broadA[i01] ?? 0) * w01 +
            (broadA[i11] ?? 0) * w11) *
          (1 - coverage)
        const sumA = coverage + addA
        if (sumA > 1e-4) {
          const detailR = detailA > 0 ? (accR[index] ?? 0) / detailA : 0
          const detailG = detailA > 0 ? (accG[index] ?? 0) / detailA : 0
          const detailB = detailA > 0 ? (accB[index] ?? 0) / detailA : 0
          const broadRed =
            (broadR[i00] ?? 0) * w00 +
            (broadR[i10] ?? 0) * w10 +
            (broadR[i01] ?? 0) * w01 +
            (broadR[i11] ?? 0) * w11
          const broadGreen =
            (broadG[i00] ?? 0) * w00 +
            (broadG[i10] ?? 0) * w10 +
            (broadG[i01] ?? 0) * w01 +
            (broadG[i11] ?? 0) * w11
          const broadBlue =
            (broadB[i00] ?? 0) * w00 +
            (broadB[i10] ?? 0) * w10 +
            (broadB[i01] ?? 0) * w01 +
            (broadB[i11] ?? 0) * w11
          outR = (detailR * coverage + broadRed * addA) / sumA
          outG = (detailG * coverage + broadGreen * addA) / sumA
          outB = (detailB * coverage + broadBlue * addA) / sumA
          outA = Math.min(1, sumA)
        }
      }
      field[o] = Math.round(outR)
      field[o + 1] = Math.round(outG)
      field[o + 2] = Math.round(outB)
      field[o + 3] = Math.round(outA * 255)
    }
  }
}

function meanStampColor(
  stamp: AdaptiveAuraStamp,
): { r: number; g: number; b: number } | null {
  const cached = stampMeans.get(stamp)
  if (cached !== undefined) return cached
  let red = 0
  let green = 0
  let blue = 0
  let weight = 0
  const rgba = stamp.rgba
  for (let i = 0; i < rgba.length; i += 4) {
    const alpha = (rgba[i + 3] ?? 0) / 255
    if (alpha < 0.05) continue
    red += (rgba[i] ?? 0) * alpha
    green += (rgba[i + 1] ?? 0) * alpha
    blue += (rgba[i + 2] ?? 0) * alpha
    weight += alpha
  }
  const mean =
    weight <= 0
      ? null
      : { r: red / weight, g: green / weight, b: blue / weight }
  stampMeans.set(stamp, mean)
  return mean
}
