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

export type AuraQuality = {
  stride: number
  bilinear: boolean
  broadStep: number
}

export type PaintScratch = {
  gridW: number
  gridH: number
  bitmapW: number
  bitmapH: number
  paintBlock: number
  srcBlock: number
  accR: Float32Array
  accG: Float32Array
  accB: Float32Array
  accA: Float32Array
  field: ImageData
  scratch: HTMLCanvasElement
  scratchCtx: CanvasRenderingContext2D
  lastPoses: Map<string, AdaptiveAuraPiecePose>
  stamps: readonly AdaptiveAuraStamp[] | null
  coarseW: number
  coarseH: number
  broadStep: number
  broadR: Float32Array
  broadG: Float32Array
  broadB: Float32Array
  broadA: Float32Array
  quality: AuraQuality
  lastPaintMs: number
  cheapFrames: number
}
