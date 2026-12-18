/** Puzzle cut geometry. See `dev/architecture.md`. */
import type { PuzzleSetup } from '../core/puzzleSetup.ts'
import { jigsawCutImpl } from './cut.impl.ts'
import { nextAllowedPieceCount as nextAllowedPieceCountImpl } from './grid.ts'
import type { PuzzleModel } from './models.ts'
import { jigsawRandomImpl } from './random.impl.ts'

export type { PieceModel, Point, PuzzleModel } from './models.ts'

/**
 * Columns and rows for nearly square pieces near `pieceCount`. The product may differ.
 * @behavior Rounds the ideal column and row counts. Each axis keeps the partner whose pieces are closer to square.
 * If those grids differ, the squarer one wins, then the one closer to `pieceCount`.
 * Returns `{ cols: 1, rows: 1 }` when inputs are non-finite or non-positive.
 */
export function chooseGrid(
  pieceCount: number,
  imageWidth: number,
  imageHeight: number,
): { cols: number; rows: number } {
  return jigsawCutImpl.chooseGrid(pieceCount, imageWidth, imageHeight)
}

/**
 * Smallest reachable piece count at least `pieceCount` for this image.
 * @behavior Walks `chooseGrid` products and returns the minimum product `>= pieceCount`.
 * Returns `pieceCount` when that count is already a reachable grid size, or `null` when inputs are invalid.
 */
export function nextAllowedPieceCount(
  pieceCount: number,
  imageWidth: number,
  imageHeight: number,
): number | null {
  return nextAllowedPieceCountImpl(pieceCount, imageWidth, imageHeight)
}

/**
 * Builds piece polygon outlines from image dimensions, piece count, and cut seed.
 * @behavior Derives the grid via `chooseGrid`, generates interlocking edge cuts, and attaches padding from cut depth.
 * Emits an OTEL `piece-logic` span `puzzle_build` when telemetry is configured.
 */
export function buildPuzzle(setup: PuzzleSetup): PuzzleModel {
  return jigsawCutImpl.buildPuzzle(setup)
}

/**
 * Mulberry32 PRNG factory for a 32-bit seed.
 * @behavior Seed `0` is replaced with `0x6d2b79f5` before the first draw.
 */
export function mulberry32(seed: number): () => number {
  return jigsawRandomImpl.mulberry32(seed)
}

/**
 * Mixes two seeds into a non-zero 32-bit value for derived RNG streams.
 */
export function mixSeed(seed: number, salt: number): number {
  return jigsawRandomImpl.mixSeed(seed, salt)
}
