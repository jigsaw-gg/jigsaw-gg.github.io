import { event, SESSION_ID_ATTR } from '../../otel/index.ts'
import { fittedOffset, type Placement } from '../../world/placement/index.ts'
import type { WorldRun } from './runtime.ts'

const SNAP_FRACTION = 0.05
const SIDES = [
  { dc: 1, dr: 0 },
  { dc: -1, dr: 0 },
  { dc: 0, dr: 1 },
  { dc: 0, dr: -1 },
] as const

type GapHit = {
  maxGapPx: number
  pieceId: string
  neighborId: string
  group: string
  col: number
  row: number
  neighborCol: number
  neighborRow: number
  connectedBy: string
}

function scanIntraGroupGaps(
  placements: readonly Placement[],
  cellW: number,
  cellH: number,
): GapHit | null {
  const byCell = new Map<string, Placement>()
  for (const piece of placements) {
    byCell.set(`${piece.col}:${piece.row}`, piece)
  }
  let worst: GapHit | null = null
  for (const piece of placements) {
    for (const side of SIDES) {
      const neighbor = byCell.get(
        `${piece.col + side.dc}:${piece.row + side.dr}`,
      )
      if (!neighbor || neighbor.group !== piece.group) continue
      if (neighbor.id < piece.id) continue
      const fit = fittedOffset(side.dc, side.dr, cellW, cellH, piece.rotation)
      const dx = neighbor.x - fit.x - piece.x
      const dy = neighbor.y - fit.y - piece.y
      const gap = Math.hypot(dx, dy)
      if (!worst || gap > worst.maxGapPx) {
        worst = {
          maxGapPx: gap,
          pieceId: piece.id,
          neighborId: neighbor.id,
          group: piece.group,
          col: piece.col,
          row: piece.row,
          neighborCol: neighbor.col,
          neighborRow: neighbor.row,
          connectedBy: piece.connectedBy || neighbor.connectedBy || '',
        }
      }
    }
  }
  return worst
}

/** Worst joined-neighbor gap among `memberIds`, using each piece's rotation. */
export function releaseMemberGap(
  placements: readonly Placement[],
  memberIds: readonly string[],
  cellW: number,
  cellH: number,
): { maxGapPx: number; rotation: number } {
  const members = new Set(memberIds)
  const subset = placements.filter((piece) => members.has(piece.id))
  const hit = scanIntraGroupGaps(subset, cellW, cellH)
  const rotation = subset[0]?.rotation ?? 0
  return { maxGapPx: hit?.maxGapPx ?? 0, rotation }
}

/**
 * Record the worst joined-neighbor gap on the resting board. Welcome and
 * merge snapshots always emit; ticks emit only when a hole is larger than
 * the snap window.
 */
export function noteBoardGap(
  run: WorldRun,
  source: 'welcome' | 'merge' | 'tick' | 'pose' | 'event' | 'release',
): void {
  const geo = run.builtRef.current
  const placements = run.restingRef.current
  if (!geo || !placements || placements.length === 0) return
  const hit = scanIntraGroupGaps(placements, geo.cellW, geo.cellH)
  const snapPx = Math.max(geo.cellW, geo.cellH) * SNAP_FRACTION
  const maxGapPx = hit?.maxGapPx ?? 0
  if (source === 'tick' || source === 'pose') {
    if (maxGapPx <= snapPx) return
  }
  const key = `${source}:${run.lastAppliedBoardRev}:${maxGapPx.toFixed(1)}`
  if (run.lastBoardGapKey === key) return
  run.lastBoardGapKey = key
  event('piece-logic', 'game_board_gap', {
    [SESSION_ID_ATTR]: run.sessionId,
    source,
    boardRev: Number(run.lastAppliedBoardRev),
    maxGapPx: Math.round(maxGapPx * 10) / 10,
    snapPx: Math.round(snapPx * 10) / 10,
    hole: maxGapPx > snapPx,
    pieceId: hit?.pieceId,
    neighborId: hit?.neighborId,
    group: hit?.group,
    col: hit?.col,
    row: hit?.row,
    neighborCol: hit?.neighborCol,
    neighborRow: hit?.neighborRow,
    connectedBy: hit?.connectedBy || undefined,
  })
}
