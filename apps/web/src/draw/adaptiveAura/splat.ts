import type {
  AdaptiveAuraFrame,
  AdaptiveAuraPiecePose,
  AdaptiveAuraStamp,
  PaintScratch,
} from './models.ts'

export function splatPose(
  stamp: AdaptiveAuraStamp,
  pose: AdaptiveAuraPiecePose,
  cellW: number,
  cellH: number,
  frame: AdaptiveAuraFrame,
  block: number,
  gridW: number,
  gridH: number,
  paint: PaintScratch,
  sign: number,
): void {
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
    paint.accR,
    paint.accG,
    paint.accB,
    paint.accA,
    sign,
  )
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
  sign: number,
): void {
  const rgba = stamp.rgba
  const width = stamp.width
  const invBlock = 1 / block
  for (let ly = 0; ly < stamp.height; ly += 1) {
    const worldY = originY + (ly + 0.5) * block
    const gy = (worldY - frameMinY) * invBlock - 0.5
    const y0 = Math.floor(gy)
    const y1 = y0 + 1
    const ty = gy - y0
    const wy0 = 1 - ty
    const row = ly * width
    for (let lx = 0; lx < width; lx += 1) {
      const i = (row + lx) * 4
      const alpha = ((rgba[i + 3] ?? 0) / 255) * sign
      if (Math.abs(alpha) <= 0.01) continue
      const worldX = originX + (lx + 0.5) * block
      const gx = (worldX - frameMinX) * invBlock - 0.5
      const x0 = Math.floor(gx)
      const x1 = x0 + 1
      const tx = gx - x0
      const wx0 = 1 - tx
      const red = rgba[i] ?? 0
      const green = rgba[i + 1] ?? 0
      const blue = rgba[i + 2] ?? 0
      addSample(
        accR,
        accG,
        accB,
        accA,
        gridW,
        gridH,
        x0,
        y0,
        red,
        green,
        blue,
        alpha * wx0 * wy0,
      )
      addSample(
        accR,
        accG,
        accB,
        accA,
        gridW,
        gridH,
        x1,
        y0,
        red,
        green,
        blue,
        alpha * tx * wy0,
      )
      addSample(
        accR,
        accG,
        accB,
        accA,
        gridW,
        gridH,
        x0,
        y1,
        red,
        green,
        blue,
        alpha * wx0 * ty,
      )
      addSample(
        accR,
        accG,
        accB,
        accA,
        gridW,
        gridH,
        x1,
        y1,
        red,
        green,
        blue,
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
  red: number,
  green: number,
  blue: number,
  weight: number,
): void {
  if (weight === 0 || x < 0 || y < 0 || x >= gridW || y >= gridH) return
  const idx = y * gridW + x
  accR[idx] += red * weight
  accG[idx] += green * weight
  accB[idx] += blue * weight
  accA[idx] += weight
}
