import { collectMeans, fillCoarseField } from './coarse.ts'
import { compositeField } from './composite.ts'
import type {
  AdaptiveAuraFrame,
  AdaptiveAuraPiecePose,
  AdaptiveAuraStamp,
  PaintScratch,
} from './models.ts'

/**
 * The stamp fade ends inside the table. Continue each piece's color to the
 * table border so the scatter box is not a hard edge.
 */
export function writeAuraField(
  frame: AdaptiveAuraFrame,
  paintBlock: number,
  cellW: number,
  cellH: number,
  stamps: ReadonlyMap<string, AdaptiveAuraStamp>,
  poses: readonly AdaptiveAuraPiecePose[],
  paint: PaintScratch,
): void {
  const pieces = collectMeans(stamps, poses, cellW, cellH)
  fillCoarseField(frame, paintBlock, cellW, cellH, pieces, paint)
  compositeField(pieces.length, paint)
}
