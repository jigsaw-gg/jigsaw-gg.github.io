import { canvasDevicePixelRatio } from './canvas.ts'

export type AdaptiveAuraStamp = {
  col: number
  row: number
  originX: number
  originY: number
  width: number
  height: number
  rgba: Uint8ClampedArray
}

export type AdaptiveAuraPiecePose = {
  col: number
  row: number
  x: number
  y: number
}

/** World rectangle the aura canvas covers. Matches the table, not the scatter box. */
export type AdaptiveAuraFrame = {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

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
  const accR = new Float32Array(gridW * gridH)
  const accG = new Float32Array(gridW * gridH)
  const accB = new Float32Array(gridW * gridH)
  const accA = new Float32Array(gridW * gridH)

  const byKey = new Map<string, AdaptiveAuraStamp>()
  for (const stamp of stamps) byKey.set(`${stamp.col}:${stamp.row}`, stamp)

  for (const pose of poses) {
    const stamp = byKey.get(`${pose.col}:${pose.row}`)
    if (!stamp) continue
    const originWorldX = pose.x + (stamp.originX * block - pose.col * cellW)
    const originWorldY = pose.y + (stamp.originY * block - pose.row * cellH)
    splatStamp(
      stamp,
      originWorldX,
      originWorldY,
      frame.minX,
      frame.minY,
      block,
      gridW,
      gridH,
      accR,
      accG,
      accB,
      accA,
    )
  }

  extendHalosToFrame(
    frame,
    block,
    cellW,
    cellH,
    gridW,
    gridH,
    byKey,
    poses,
    accR,
    accG,
    accB,
    accA,
  )

  const field = ctx.createImageData(gridW, gridH)
  for (let i = 0; i < gridW * gridH; i += 1) {
    const alpha = accA[i] ?? 0
    const o = i * 4
    if (alpha <= 1e-4) {
      field.data[o + 3] = 0
      continue
    }
    field.data[o] = Math.round((accR[i] ?? 0) / alpha)
    field.data[o + 1] = Math.round((accG[i] ?? 0) / alpha)
    field.data[o + 2] = Math.round((accB[i] ?? 0) / alpha)
    field.data[o + 3] = Math.round(Math.min(1, alpha) * 255)
  }

  const scratch = document.createElement('canvas')
  scratch.width = gridW
  scratch.height = gridH
  const scratchCtx = scratch.getContext('2d')
  if (!scratchCtx) return
  scratchCtx.putImageData(field, 0, 0)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(scratch, 0, 0, bitmapW, bitmapH)
}

type HaloMean = { x: number; y: number; r: number; g: number; b: number }

/**
 * The stamp fade ends inside the table. Continue each piece's color to the
 * table border so the scatter box is not a hard edge.
 */
function extendHalosToFrame(
  frame: AdaptiveAuraFrame,
  block: number,
  cellW: number,
  cellH: number,
  gridW: number,
  gridH: number,
  stamps: ReadonlyMap<string, AdaptiveAuraStamp>,
  poses: readonly AdaptiveAuraPiecePose[],
  accR: Float32Array,
  accG: Float32Array,
  accB: Float32Array,
  accA: Float32Array,
): void {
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
  if (pieces.length === 0) return
  const temperature = Math.max(cellW, cellH) * 1.6
  for (let y = 0; y < gridH; y += 1) {
    const worldY = frame.minY + (y + 0.5) * block
    for (let x = 0; x < gridW; x += 1) {
      const index = y * gridW + x
      const detailA = accA[index] ?? 0
      const coverage = Math.min(1, detailA)
      if (coverage >= 0.92) continue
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
      if (weightSum <= 0) continue
      const broadA = Math.max(0.42, Math.exp(-nearest / (temperature * 4)))
      const add = broadA * (1 - coverage)
      const sumA = coverage + add
      if (sumA <= 1e-4) continue
      const detailR = detailA > 0 ? (accR[index] ?? 0) / detailA : 0
      const detailG = detailA > 0 ? (accG[index] ?? 0) / detailA : 0
      const detailB = detailA > 0 ? (accB[index] ?? 0) / detailA : 0
      accR[index] = detailR * coverage + (red / weightSum) * add
      accG[index] = detailG * coverage + (green / weightSum) * add
      accB[index] = detailB * coverage + (blue / weightSum) * add
      accA[index] = sumA
    }
  }
}

function meanStampColor(
  stamp: AdaptiveAuraStamp,
): { r: number; g: number; b: number } | null {
  let red = 0
  let green = 0
  let blue = 0
  let weight = 0
  for (let i = 0; i < stamp.rgba.length; i += 4) {
    const alpha = (stamp.rgba[i + 3] ?? 0) / 255
    if (alpha < 0.05) continue
    red += (stamp.rgba[i] ?? 0) * alpha
    green += (stamp.rgba[i + 1] ?? 0) * alpha
    blue += (stamp.rgba[i + 2] ?? 0) * alpha
    weight += alpha
  }
  if (weight <= 0) return null
  return { r: red / weight, g: green / weight, b: blue / weight }
}

function splatStamp(
  stamp: AdaptiveAuraStamp,
  originX: number,
  originY: number,
  frameMinX: number,
  frameMinY: number,
  block: number,
  gridW: number,
  gridH: number,
  accR: Float32Array,
  accG: Float32Array,
  accB: Float32Array,
  accA: Float32Array,
): void {
  for (let ly = 0; ly < stamp.height; ly += 1) {
    for (let lx = 0; lx < stamp.width; lx += 1) {
      const i = (ly * stamp.width + lx) * 4
      const alpha = (stamp.rgba[i + 3] ?? 0) / 255
      if (alpha <= 0.01) continue
      const worldX = originX + (lx + 0.5) * block
      const worldY = originY + (ly + 0.5) * block
      const gx = (worldX - frameMinX) / block - 0.5
      const gy = (worldY - frameMinY) / block - 0.5
      const x0 = Math.floor(gx)
      const y0 = Math.floor(gy)
      const tx = gx - x0
      const ty = gy - y0
      addSample(
        accR,
        accG,
        accB,
        accA,
        gridW,
        gridH,
        x0,
        y0,
        stamp,
        i,
        alpha * (1 - tx) * (1 - ty),
      )
      addSample(
        accR,
        accG,
        accB,
        accA,
        gridW,
        gridH,
        x0 + 1,
        y0,
        stamp,
        i,
        alpha * tx * (1 - ty),
      )
      addSample(
        accR,
        accG,
        accB,
        accA,
        gridW,
        gridH,
        x0,
        y0 + 1,
        stamp,
        i,
        alpha * (1 - tx) * ty,
      )
      addSample(
        accR,
        accG,
        accB,
        accA,
        gridW,
        gridH,
        x0 + 1,
        y0 + 1,
        stamp,
        i,
        alpha * tx * ty,
      )
    }
  }
}

function addSample(
  accR: Float32Array,
  accG: Float32Array,
  accB: Float32Array,
  accA: Float32Array,
  gridW: number,
  gridH: number,
  x: number,
  y: number,
  stamp: AdaptiveAuraStamp,
  i: number,
  weight: number,
): void {
  if (weight <= 0 || x < 0 || y < 0 || x >= gridW || y >= gridH) return
  const idx = y * gridW + x
  accR[idx] += (stamp.rgba[i] ?? 0) * weight
  accG[idx] += (stamp.rgba[i + 1] ?? 0) * weight
  accB[idx] += (stamp.rgba[i + 2] ?? 0) * weight
  accA[idx] += weight
}
