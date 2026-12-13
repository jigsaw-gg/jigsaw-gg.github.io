import type { BoardSnapshotJson } from '../../network/gameClient.ts'
import type { Placement } from '../../world/placement/index.ts'
import { idFromIndex } from '../../world/groups/index.ts'
import {
  boardJsonToPlacements,
  syncPieceRevsFromSnapshot,
  type RelayBoardApplyContext,
} from '../applyTick.ts'
import type { WorldRun } from './runtime.ts'

export function applyBoard(run: WorldRun, placements: Placement[]): void {
  run.restingRef.current = placements
}

export function skipHeldIds(run: WorldRun): Set<string> {
  const ids = new Set<string>()
  const geo = run.builtRef.current
  const local = run.localDragRef.current
  if (local?.claimed) {
    for (const id of local.members) ids.add(id)
  }
  if (geo) {
    for (const holding of run.holdingsRef.current) {
      for (const idx of holding.memberPieceIndices) {
        ids.add(idFromIndex(idx, geo.cols))
      }
    }
  }
  return ids
}

export function absorbAuthoritativeBoard(
  run: WorldRun,
  snapshot: BoardSnapshotJson,
  cols: number,
  template: readonly Placement[],
): void {
  applyBoard(run, boardJsonToPlacements(snapshot, cols, template))
  syncPieceRevsFromSnapshot(run.pieceRevByIndex, snapshot.pieces)
  const br = Number(snapshot.boardRev)
  if (Number.isFinite(br) && br >= 0) {
    run.lastAppliedBoardRev = BigInt(br)
  }
}

export function relayBoardApply(
  run: WorldRun,
): RelayBoardApplyContext | undefined {
  return run.remoteSync.profile === 'relay'
    ? {
        localPlayerId: run.playerRef.current.id,
        pendingLocalCommit: run.relayBoardGuard.pendingLocalCommit,
      }
    : undefined
}
