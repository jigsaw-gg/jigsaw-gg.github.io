import { withSpan } from '../../otel/index.ts'
import { mixSeed, mulberry32, type PuzzleModel } from '../../jigsaw/index.ts'
import { slotsAroundReserve } from './seats.ts'
import { pieceId, type Placement, type ScatteredBoard } from './types.ts'

const SLOT_GAP = 0.28 * 2
const SLOT_JITTER = 0.08
const SCATTER_SALT = 81_001
const RESERVE_SALT = 81_017
const RAY_TURN_DEG = 5
const RAY_ANGLE_EPS = 1e-3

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

/**
 * Empty center for the initial scatter.
 * A1 keeps the image area, with a seeded corner-ray turn of ±5°.
 * The returned box is A1 scaled up, still at A1's ratio, until the
 * assembled image fits and one piece still fits between that image and
 * the nearest starting piece.
 */
function reserveAroundImage(
  imageW: number,
  imageH: number,
  cellW: number,
  cellH: number,
  seed: number,
): { reserveW: number; reserveH: number } {
  const width = Math.max(1, imageW)
  const height = Math.max(1, imageH)
  const area = width * height
  const rng = mulberry32(mixSeed(seed >>> 0, RESERVE_SALT))
  const turn = ((rng() * 2 - 1) * RAY_TURN_DEG * Math.PI) / 180
  const halfW = width / 2
  const halfH = height / 2
  const dx = halfW * Math.cos(turn) - halfH * Math.sin(turn)
  const dy = halfW * Math.sin(turn) + halfH * Math.cos(turn)
  const phi = Math.min(
    Math.PI / 2 - RAY_ANGLE_EPS,
    Math.max(RAY_ANGLE_EPS, Math.atan2(Math.abs(dy), Math.abs(dx))),
  )
  const ratio = Math.tan(phi)
  const a1W = Math.sqrt(area / ratio)
  const a1H = a1W * ratio
  const gapX = cellW * SLOT_GAP
  const gapY = cellH * SLOT_GAP
  const needW = width + 2 * Math.max(0, cellW - gapX)
  const needH = height + 2 * Math.max(0, cellH - gapY)
  const scale = Math.max(needW / a1W, needH / a1H)
  return { reserveW: a1W * scale, reserveH: a1H * scale }
}

function scatterPiecesBody(model: PuzzleModel, seed: number): ScatteredBoard {
  const { cols, rows, cellW, cellH, pad, pieces } = model
  const gapX = cellW * SLOT_GAP
  const gapY = cellH * SLOT_GAP
  const marginX = pad + cellW * (SLOT_JITTER / 2)
  const marginY = pad + cellH * (SLOT_JITTER / 2)
  const { reserveW, reserveH } = reserveAroundImage(
    cols * cellW,
    rows * cellH,
    cellW,
    cellH,
    seed,
  )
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
      rotation: 0,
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
