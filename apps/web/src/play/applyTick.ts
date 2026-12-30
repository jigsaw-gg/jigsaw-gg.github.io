import type { BoardSnapshot, PieceState, Tick } from '../network/gen/game_pb.ts'
import { dequantize } from '../world/motion/index.ts'
import { normalizeTurns, type Placement } from '../world/placement/index.ts'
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

/**
 * Pending local release. Relay keeps a piece until wire attributes it to us.
 * Repaired (`keepUntilBoardRev`) keeps it until the board rev is from after
 * the release, without the relay committer check.
 */
export type RelayBoardApplyContext = {
  localPlayerId: string
  pendingLocalCommit: ReadonlySet<number>
  keepUntilBoardRev?: bigint
}

function keepPendingLocalPose(
  relay: RelayBoardApplyContext | undefined,
  pieceIndex: number,
  state: PieceState,
  pieceRevByIndex: Map<number, number> | undefined,
  boardRev: bigint,
): boolean {
  if (!relay || !relay.pendingLocalCommit.has(pieceIndex)) return false
  const floor = relay.keepUntilBoardRev
  if (floor != null && floor > 0n) return boardRev < floor
  if (!pieceRevByIndex) return false
  return relayKeepLocalPlacement(
    relay.localPlayerId,
    pieceIndex,
    state,
    relay.pendingLocalCommit,
    pieceRevByIndex,
  )
}

export function pieceStateToJson(piece: PieceState): PieceStateJson {
  return {
    pieceIndex: piece.pieceIndex,
    xQ: piece.xQ,
    yQ: piece.yQ,
    groupId: piece.groupId,
    rev: piece.rev,
    rotation: normalizeTurns(piece.rotation),
    connectedByPlayerId: piece.connectedByPlayerId,
  }
}

export function protoBoardToJson(board: BoardSnapshot): BoardSnapshotJson {
  return {
    boardRev: Number(board.boardRev),
    pieces: board.pieces.map(pieceStateToJson),
    edgeFixed: board.edgeFixed,
    edgeGroupId: board.edgeGroupId,
  }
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
      rotation: normalizeTurns(state.rotation ?? 0),
      connectedBy: state.connectedByPlayerId ?? '',
    }
  })
}

export function applyPieceStates(
  current: Placement[],
  pieces: readonly PieceState[],
  cols: number,
  skipIds: ReadonlySet<string>,
  pieceRevByIndex: Map<number, number> | undefined,
  relay: RelayBoardApplyContext | undefined,
  boardRev: bigint,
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
    if (keepPendingLocalPose(relay, idx, state, pieceRevByIndex, boardRev)) {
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
    piece.rotation = normalizeTurns(state.rotation)
    piece.connectedBy = state.connectedByPlayerId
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
        keepPendingLocalPose(
          relay,
          index,
          state,
          pieceRevByIndex,
          tick.boardRev,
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
        rotation: normalizeTurns(state.rotation),
        connectedBy: state.connectedByPlayerId,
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
    tick.boardRev,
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
      rotation: piece.rotation,
    })
  }
  return out
}
