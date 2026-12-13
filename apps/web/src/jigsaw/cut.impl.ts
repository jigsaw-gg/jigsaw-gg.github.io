import { withSpan } from '../otel/index.ts'
import type { PuzzleSetup } from '../core/puzzleSetup.ts'
import type { PieceModel, Point, PuzzleModel } from './models.ts'
import { jigsawRandomImpl } from './random.impl.ts'
import { chooseGrid } from './grid.ts'
import type { LocalPoint } from './dip.ts'
import { razorCut } from './razor.ts'

function buildPuzzle(setup: PuzzleSetup): PuzzleModel {
  return withSpan('piece-logic', 'puzzle_build', () => buildPuzzleBody(setup), {
    pieceCount: setup.pieceCount,
    imageWidth: setup.imageWidth,
    imageHeight: setup.imageHeight,
    seed: setup.seed,
  })
}

export const jigsawCutImpl = {
  chooseGrid,
  buildPuzzle,
}

function buildPuzzleBody(setup: PuzzleSetup): PuzzleModel {
  const { cols, rows } = chooseGrid(
    setup.pieceCount,
    setup.imageWidth,
    setup.imageHeight,
  )
  const cellW = setup.imageWidth / cols
  const cellH = setup.imageHeight / rows
  const horizontal = new Map<string, Point[]>()
  const vertical = new Map<string, Point[]>()
  let maxDepth = 0

  for (let boundary = 1; boundary < rows; boundary += 1) {
    for (let col = 0; col < cols; col += 1) {
      const cut = razorCut(rngFor(setup.seed, 1, col, boundary), cellW, cellH)
      maxDepth = Math.max(maxDepth, cut.depth)
      const y = boundary * cellH
      const x = col * cellW
      horizontal.set(
        edgeKey(col, boundary),
        placeCut(x, y, x + cellW, y, cut.points),
      )
    }
  }

  for (let boundary = 1; boundary < cols; boundary += 1) {
    for (let row = 0; row < rows; row += 1) {
      const cut = razorCut(rngFor(setup.seed, 2, boundary, row), cellH, cellW)
      maxDepth = Math.max(maxDepth, cut.depth)
      const x = boundary * cellW
      const y = row * cellH
      vertical.set(
        edgeKey(boundary, row),
        placeCut(x, y, x, y + cellH, cut.points),
      )
    }
  }

  const pieces: PieceModel[] = []
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const x = col * cellW
      const y = row * cellH
      const points: Point[] = []
      append(
        points,
        row === 0
          ? straight(x, y, x + cellW, y)
          : (horizontal.get(edgeKey(col, row)) ?? straight(x, y, x + cellW, y)),
        false,
      )
      append(
        points,
        col === cols - 1
          ? straight(x + cellW, y, x + cellW, y + cellH)
          : (vertical.get(edgeKey(col + 1, row)) ??
              straight(x + cellW, y, x + cellW, y + cellH)),
        false,
      )
      const bottomIsOuter = row === rows - 1
      append(
        points,
        bottomIsOuter
          ? straight(x + cellW, y + cellH, x, y + cellH)
          : (horizontal.get(edgeKey(col, row + 1)) ??
              straight(x, y + cellH, x + cellW, y + cellH)),
        // Stored cuts run left to right; the piece walks the bottom right to left.
        // The outer edge is already in that direction.
        !bottomIsOuter,
      )
      const leftIsOuter = col === 0
      append(
        points,
        leftIsOuter
          ? straight(x, y + cellH, x, y)
          : (vertical.get(edgeKey(col, row)) ?? straight(x, y, x, y + cellH)),
        // Stored cuts run top to bottom; the piece walks the left side upward.
        !leftIsOuter,
      )
      pieces.push({ col, row, points })
    }
  }

  return {
    cols,
    rows,
    cellW,
    cellH,
    pad: Math.ceil(maxDepth + 4),
    pieces,
  }
}

function placeCut(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  points: LocalPoint[],
): Point[] {
  const dx = x1 - x0
  const dy = y1 - y0
  const len = Math.hypot(dx, dy) || 1
  const fx = dx / len
  const fy = dy / len
  const nx = -fy
  const ny = fx
  return points.map((point) => ({
    x: x0 + fx * point.along + nx * point.lat,
    y: y0 + fy * point.along + ny * point.lat,
  }))
}

function straight(x0: number, y0: number, x1: number, y1: number): Point[] {
  return [
    { x: x0, y: y0 },
    { x: x1, y: y1 },
  ]
}

function append(points: Point[], edge: Point[], reverse: boolean): void {
  const sequence = reverse ? [...edge].reverse() : edge
  const start = points.length === 0 ? 0 : 1
  for (let index = start; index < sequence.length; index += 1) {
    points.push(sequence[index])
  }
}

function edgeKey(a: number, b: number): string {
  return `${a}:${b}`
}

function rngFor(
  seed: number,
  kind: number,
  a: number,
  b: number,
): () => number {
  const salt = kind * 1_000_003 + a * 1_009 + b
  return jigsawRandomImpl.mulberry32(jigsawRandomImpl.mixSeed(seed >>> 0, salt))
}
