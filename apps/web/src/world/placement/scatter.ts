import { withSpan } from '../../otel/index.ts'
import { mixSeed, mulberry32, type PuzzleModel } from '../../jigsaw/index.ts'
import { slotsAroundReserve } from './seats.ts'
import { pieceId, type Placement, type ScatteredBoard } from './types.ts'

const SLOT_GAP = 0.28 * 2
const SLOT_JITTER = 0.08
const RESERVE_RATIO = 16 / 9
const SCATTER_SALT = 81_001

export function scatterPieces(
  model: PuzzleModel,
  seed: number,
): ScatteredBoard {
  return withSpan(
    'piece-logic',
    'puzzle_scatter',
    () => scatterPiecesBody(model, seed),
    {
      cols: model.cols,
      rows: model.rows,
      pieces: model.pieces.length,
      seed,
    },
  )
}

function scatterPiecesBody(model: PuzzleModel, seed: number): ScatteredBoard {
  const { cols, rows, cellW, cellH, pad, pieces } = model
  const gapX = cellW * SLOT_GAP
  const gapY = cellH * SLOT_GAP
  const marginX = pad + cellW * (SLOT_JITTER / 2)
  const marginY = pad + cellH * (SLOT_JITTER / 2)
  // Same area as the source image, left empty as a 16:9 center.
  const imageArea = Math.max(1, cols * cellW * rows * cellH)
  const reserveW = Math.sqrt(imageArea * RESERVE_RATIO)
  const reserveH = reserveW / RESERVE_RATIO
  const rng = mulberry32(mixSeed(seed >>> 0, SCATTER_SALT))
  const around = slotsAroundReserve(
    pieces.length,
    reserveW,
    reserveH,
    cellW,
    cellH,
    gapX,
    gapY,
  )
  let minX = -reserveW / 2
  let minY = -reserveH / 2
  let maxX = reserveW / 2
  let maxY = reserveH / 2
  for (const slot of around) {
    minX = Math.min(minX, slot.x)
    minY = Math.min(minY, slot.y)
    maxX = Math.max(maxX, slot.x + cellW)
    maxY = Math.max(maxY, slot.y + cellH)
  }
  const shiftX = marginX - minX
  const shiftY = marginY - minY
  const playW = maxX - minX + marginX * 2
  const playH = maxY - minY + marginY * 2
  const order = pieces.map((piece) => pieceId(piece.col, piece.row))
  for (let index = order.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rng() * (index + 1))
    const current = order[index]
    order[index] = order[swap] ?? current
    order[swap] = current
  }
  if (
    order.length > 1 &&
    order.every(
      (id, index) => id === pieceId(index % cols, Math.floor(index / cols)),
    )
  ) {
    const first = order[0]
    order[0] = order[1] ?? first
    order[1] = first
  }
  const slotOf = new Map(order.map((id, index) => [id, index]))
  const placements: Placement[] = pieces.map((piece) => {
    const id = pieceId(piece.col, piece.row)
    const slot = around[slotOf.get(id) ?? 0]
    const jitterX = (rng() - 0.5) * cellW * SLOT_JITTER
    const jitterY = (rng() - 0.5) * cellH * SLOT_JITTER
    return {
      id,
      col: piece.col,
      row: piece.row,
      x: (slot?.x ?? 0) + shiftX + jitterX,
      y: (slot?.y ?? 0) + shiftY + jitterY,
      group: id,
    }
  })
  return {
    playW,
    playH,
    cellW,
    cellH,
    pad,
    placements,
    reserve: {
      minX: -reserveW / 2 + shiftX,
      minY: -reserveH / 2 + shiftY,
      maxX: reserveW / 2 + shiftX,
      maxY: reserveH / 2 + shiftY,
    },
  }
}
