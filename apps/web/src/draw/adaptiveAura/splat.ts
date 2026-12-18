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
  srcBlock: number,
  pixel: number,
  paintBlock: number,
  gridW: number,
  gridH: number,
  paint: PaintScratch,
  bilinear: boolean,
): void {
  const originWorldX = pose.x + (stamp.originX * srcBlock - pose.col * cellW)
  const originWorldY = pose.y + (stamp.originY * srcBlock - pose.row * cellH)
  if (bilinear) {
    splatBilinear(
      stamp,
      originWorldX,
      originWorldY,
      frame.minX,
      frame.minY,
      pixel,
      paintBlock,
      gridW,
      gridH,
      paint,
    )
    return
  }
  splatNearest(
    stamp,
    originWorldX,
    originWorldY,
    frame.minX,
    frame.minY,
    pixel,
    paintBlock,
    gridW,
    gridH,
    paint,
  )
}

function splatNearest(
  stamp: AdaptiveAuraStamp,
  originX: number,
  originY: number,
  frameMinX: number,
  frameMinY: number,
  pixel: number,
  paintBlock: number,
  gridW: number,
  gridH: number,
  paint: PaintScratch,
): void {
  const rgba = stamp.rgba
  const width = stamp.width
  const invBlock = 1 / paintBlock
  const accR = paint.accR
  const accG = paint.accG
  const accB = paint.accB
  const accA = paint.accA
  for (let ly = 0; ly < stamp.height; ly += 1) {
    const worldY = originY + (ly + 0.5) * pixel
    const gy = Math.round((worldY - frameMinY) * invBlock - 0.5)
    if (gy < 0 || gy >= gridH) continue
    const row = ly * width
    const gridRow = gy * gridW
    for (let lx = 0; lx < width; lx += 1) {
      const i = (row + lx) * 4
      const alphaByte = rgba[i + 3] ?? 0
      if (alphaByte <= 2) continue
      const worldX = originX + (lx + 0.5) * pixel
      const gx = Math.round((worldX - frameMinX) * invBlock - 0.5)
      if (gx < 0 || gx >= gridW) continue
      const alpha = alphaByte / 255
      const idx = gridRow + gx
      accR[idx] += (rgba[i] ?? 0) * alpha
      accG[idx] += (rgba[i + 1] ?? 0) * alpha
      accB[idx] += (rgba[i + 2] ?? 0) * alpha
      accA[idx] += alpha
    }
  }
}

function splatBilinear(
  stamp: AdaptiveAuraStamp,
  originX: number,
  originY: number,
  frameMinX: number,
  frameMinY: number,
  pixel: number,
  paintBlock: number,
  gridW: number,
  gridH: number,
  paint: PaintScratch,
): void {
  const rgba = stamp.rgba
  const width = stamp.width
  const invBlock = 1 / paintBlock
  for (let ly = 0; ly < stamp.height; ly += 1) {
    const worldY = originY + (ly + 0.5) * pixel
    const gy = (worldY - frameMinY) * invBlock - 0.5
    const y0 = Math.floor(gy)
    const y1 = y0 + 1
    const ty = gy - y0
    const wy0 = 1 - ty
    const row = ly * width
    for (let lx = 0; lx < width; lx += 1) {
      const i = (row + lx) * 4
      const alpha = (rgba[i + 3] ?? 0) / 255
      if (alpha <= 0.01) continue
      const worldX = originX + (lx + 0.5) * pixel
      const gx = (worldX - frameMinX) * invBlock - 0.5
      const x0 = Math.floor(gx)
      const x1 = x0 + 1
      const tx = gx - x0
      const wx0 = 1 - tx
      const red = rgba[i] ?? 0
      const green = rgba[i + 1] ?? 0
      const blue = rgba[i + 2] ?? 0
      addSample(
        paint,
        gridW,
        gridH,
        x0,
        y0,
        red,
        green,
        blue,
        alpha * wx0 * wy0,
      )
      addSample(paint, gridW, gridH, x1, y0, red, green, blue, alpha * tx * wy0)
      addSample(paint, gridW, gridH, x0, y1, red, green, blue, alpha * wx0 * ty)
      addSample(paint, gridW, gridH, x1, y1, red, green, blue, alpha * tx * ty)
    }
  }
}

function addSample(
  paint: PaintScratch,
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
  paint.accR[idx] += red * weight
  paint.accG[idx] += green * weight
  paint.accB[idx] += blue * weight
  paint.accA[idx] += weight
}
