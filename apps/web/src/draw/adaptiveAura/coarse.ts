import type {
  AdaptiveAuraFrame,
  AdaptiveAuraPiecePose,
  AdaptiveAuraStamp,
  PaintScratch,
} from './models.ts'

export type HaloMean = { x: number; y: number; r: number; g: number; b: number }

const stampMeans = new WeakMap<
  AdaptiveAuraStamp,
  { r: number; g: number; b: number } | null
>()

export function collectMeans(
  stamps: ReadonlyMap<string, AdaptiveAuraStamp>,
  poses: readonly AdaptiveAuraPiecePose[],
  cellW: number,
  cellH: number,
): HaloMean[] {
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
  return pieces
}

export function fillCoarseField(
  frame: AdaptiveAuraFrame,
  paintBlock: number,
  cellW: number,
  cellH: number,
  pieces: readonly HaloMean[],
  paint: PaintScratch,
): void {
  const gridW = paint.gridW
  const gridH = paint.gridH
  const broadStep = paint.broadStep
  const coarseW = paint.coarseW
  const coarseH = paint.coarseH
  const broadR = paint.broadR
  const broadG = paint.broadG
  const broadB = paint.broadB
  const broadA = paint.broadA
  if (pieces.length === 0) {
    broadR.fill(0)
    broadG.fill(0)
    broadB.fill(0)
    broadA.fill(0)
    return
  }
  const temperature = Math.max(cellW, cellH) * 1.6
  const invTemp = 1 / temperature
  const reach = temperature * 6
  const reach2 = reach * reach
  const fade = temperature * 4
  for (let cy = 0; cy < coarseH; cy += 1) {
    const y = Math.min(gridH - 1, cy * broadStep)
    const worldY = frame.minY + (y + 0.5) * paintBlock
    for (let cx = 0; cx < coarseW; cx += 1) {
      const x = Math.min(gridW - 1, cx * broadStep)
      const worldX = frame.minX + (x + 0.5) * paintBlock
      let red = 0
      let green = 0
      let blue = 0
      let weightSum = 0
      let nearest = Number.POSITIVE_INFINITY
      for (const piece of pieces) {
        const dx = worldX - piece.x
        const dy = worldY - piece.y
        const dist2 = dx * dx + dy * dy
        if (dist2 > reach2) continue
        const dist = Math.sqrt(dist2)
        const weight = Math.exp(-dist * invTemp)
        red += piece.r * weight
        green += piece.g * weight
        blue += piece.b * weight
        weightSum += weight
        if (dist < nearest) nearest = dist
      }
      const index = cy * coarseW + cx
      if (weightSum <= 0) {
        broadR[index] = 0
        broadG[index] = 0
        broadB[index] = 0
        broadA[index] = 0.42
        continue
      }
      broadR[index] = red / weightSum
      broadG[index] = green / weightSum
      broadB[index] = blue / weightSum
      broadA[index] = Math.max(0.42, Math.exp(-nearest / fade))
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
