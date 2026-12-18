import type { PaintScratch } from './models.ts'

export function compositeField(pieceCount: number, paint: PaintScratch): void {
  const gridW = paint.gridW
  const gridH = paint.gridH
  const accR = paint.accR
  const accG = paint.accG
  const accB = paint.accB
  const accA = paint.accA
  const field = paint.field.data
  const coarseW = paint.coarseW
  const coarseH = paint.coarseH
  const broadStep = paint.broadStep
  const broadR = paint.broadR
  const broadG = paint.broadG
  const broadB = paint.broadB
  const broadA = paint.broadA
  for (let y = 0; y < gridH; y += 1) {
    const gy = y / broadStep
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
      if (coverage >= 0.92 || pieceCount === 0) {
        if (detailA > 1e-4) {
          outR = (accR[index] ?? 0) / detailA
          outG = (accG[index] ?? 0) / detailA
          outB = (accB[index] ?? 0) / detailA
          outA = Math.min(1, detailA)
        }
      } else {
        const gx = x / broadStep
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
