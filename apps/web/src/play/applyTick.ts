import type { PieceState, Tick } from '../network/gen/game_pb.ts'
import { dequantize } from '../world/motion/index.ts'
import type { Placement } from '../world/placement/index.ts'
import { idFromIndex } from '../world/groups/index.ts'
import {
  pieceWireRevIsStale,
  relayKeepLocalPlacement,
} from './relayBoardGuard.ts'
import type {
  BoardSnapshotJson,
  PieceStateJson,
} from '../network/gameClient.ts'

export function syncPieceRevsFromSnapshot(
  pieceRevByIndex: Map<number, number>,
  pieces: ReadonlyArray<{ pieceIndex: number; rev: number }>,
): void {
  for (const piece of pieces) {
    pieceRevByIndex.set(piece.pieceIndex, piece.rev >>> 0)
  }
}

export { pieceWireRevIsStale } from './relayBoardGuard.ts'

export type ApplyTickBoardResult = {
  placements: Placement[]
  skippedStaleRev: number
  skippedRelayLocal: number
}

/** When set, relay profile keeps local poses for pending self-commits on stale wire. */
export type RelayBoardApplyContext = {
  localPlayerId: string
  pendingLocalCommit: ReadonlySet<number>
}

export function boardJsonToPlacements(
  board: BoardSnapshotJson,
  cols: number,
  template: readonly Placement[],
): Placement[] {
  const byIndex = new Map<number, PieceStateJson>()
  for (const piece of board.pieces) byIndex.set(piece.pieceIndex, piece)
  return template.map((base, index) => {
    const state = byIndex.get(index)
    if (!state) return { ...base }
    return {
      ...base,
      x: dequantize(state.xQ),
      y: dequantize(state.yQ),
      group: idFromIndex(state.groupId, cols),
    }
  })
}

export function applyPieceStates(
  current: Placement[],
  pieces: readonly PieceState[],
  cols: number,
  skipIds: ReadonlySet<string>,
  pieceRevByIndex?: Map<number, number>,
  relay?: RelayBoardApplyContext,
): ApplyTickBoardResult {
  if (pieces.length === 0) {
    return { placements: current, skippedStaleRev: 0, skippedRelayLocal: 0 }
  }
  const next = current.map((piece) => ({ ...piece }))
  let skippedStaleRev = 0
  let skippedRelayLocal = 0
  for (const state of pieces) {
    const id = idFromIndex(state.pieceIndex, cols)
    if (skipIds.has(id)) continue
    const idx = state.pieceIndex
    if (
      relay &&
      pieceRevByIndex &&
      relayKeepLocalPlacement(
        relay.localPlayerId,
        idx,
        state,
        relay.pendingLocalCommit,
        pieceRevByIndex,
      )
    ) {
      skippedRelayLocal += 1
      continue
    }
    if (
      pieceRevByIndex &&
      pieceWireRevIsStale(pieceRevByIndex, idx, state.rev)
    ) {
      skippedStaleRev += 1
      continue
    }
    const piece = next[idx]
    if (!piece) continue
    piece.x = dequantize(state.xQ)
    piece.y = dequantize(state.yQ)
    piece.group = idFromIndex(state.groupId, cols)
    pieceRevByIndex?.set(idx, state.rev >>> 0)
  }
  return { placements: next, skippedStaleRev, skippedRelayLocal }
}

export function applyTickBoard(
  current: Placement[],
  tick: Tick,
  cols: number,
  template: readonly Placement[],
  skipIds: ReadonlySet<string>,
  pieceRevByIndex?: Map<number, number>,
  relay?: RelayBoardApplyContext,
): ApplyTickBoardResult {
  if (tick.resync) {
    const byIndex = new Map<number, PieceState>()
    for (const piece of tick.pieceDeltas) byIndex.set(piece.pieceIndex, piece)
    let skippedStaleRev = 0
    let skippedRelayLocal = 0
    const placements = template.map((base, index) => {
      const id = base.id
      if (skipIds.has(id)) {
        const local = current[index]
        return local ? { ...local } : { ...base }
      }
      const state = byIndex.get(index)
      if (!state) {
        const local = current[index]
        return local ? { ...local } : { ...base }
      }
      if (
        relay &&
        pieceRevByIndex &&
        relayKeepLocalPlacement(
          relay.localPlayerId,
          index,
          state,
          relay.pendingLocalCommit,
          pieceRevByIndex,
        )
      ) {
        skippedRelayLocal += 1
        const local = current[index]
        return local ? { ...local } : { ...base }
      }
      if (
        pieceRevByIndex &&
        pieceWireRevIsStale(pieceRevByIndex, index, state.rev)
      ) {
        skippedStaleRev += 1
        const local = current[index]
        return local ? { ...local } : { ...base }
      }
      pieceRevByIndex?.set(index, state.rev >>> 0)
      return {
        ...base,
        x: dequantize(state.xQ),
        y: dequantize(state.yQ),
        group: idFromIndex(state.groupId, cols),
      }
    })
    return { placements, skippedStaleRev, skippedRelayLocal }
  }
  return applyPieceStates(
    current,
    tick.pieceDeltas,
    cols,
    skipIds,
    pieceRevByIndex,
    relay,
  )
}

export function placementsToFinalPoses(
  placements: readonly Placement[],
  cols: number,
  rows: number,
  memberIds: readonly string[],
): PieceStateJson[] {
  const count = cols * rows
  const out: PieceStateJson[] = []
  for (const id of memberIds) {
    const piece = placements.find((p) => p.id === id)
    if (!piece) continue
    const index = piece.row * cols + piece.col
    if (index < 0 || index >= count) continue
    const groupParts = piece.group.split(':')
    const gCol = Number(groupParts[0])
    const gRow = Number(groupParts[1])
    const groupId =
      Number.isInteger(gCol) && Number.isInteger(gRow)
        ? gRow * cols + gCol
        : index
    out.push({
      pieceIndex: index,
      xQ: Math.round(piece.x * 32),
      yQ: Math.round(piece.y * 32),
      groupId,
      rev: 0,
    })
  }
  return out
}
