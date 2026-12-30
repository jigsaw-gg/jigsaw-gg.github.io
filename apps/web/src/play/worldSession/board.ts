import type { BoardSnapshotJson } from '../../network/gameClient.ts'
import type { Placement } from '../../world/placement/index.ts'
import { idFromIndex } from '../../world/groups/index.ts'
import { noteEdgeLock } from './edgeLock.ts'
import {
  boardJsonToPlacements,
  syncPieceRevsFromSnapshot,
  type RelayBoardApplyContext,
} from '../applyTick.ts'
import { noteBoardGap } from './boardGap.ts'
import type { WorldRun } from './runtime.ts'

export function applyBoard(run: WorldRun, placements: Placement[]): void {
  run.restingRef.current = placements
}

const UNCONFIRMED_HOLD_MS = 2000

export function skipHeldIds(run: WorldRun): Set<string> {
  const ids = new Set<string>()
  const geo = run.builtRef.current
  const local = run.localDragRef.current
  if (local?.claimed) {
    for (const id of local.members) ids.add(id)
  }
  const now = performance.now()
  for (const [claimId, pending] of run.unconfirmedHolds) {
    if (now - pending.releasedAt > UNCONFIRMED_HOLD_MS) {
      run.unconfirmedHolds.delete(claimId)
      continue
    }
    for (const piece of pending.before) ids.add(piece.id)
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
  source: 'welcome' | 'merge' | 'event' = 'merge',
): void {
  applyBoard(run, boardJsonToPlacements(snapshot, cols, template))
  if (snapshot.edgeFixed !== undefined) {
    noteEdgeLock(run, snapshot.edgeFixed, snapshot.edgeGroupId ?? 0)
  }
  syncPieceRevsFromSnapshot(run.pieceRevByIndex, snapshot.pieces)
  const br = Number(snapshot.boardRev)
  if (Number.isFinite(br) && br >= 0) {
    run.lastAppliedBoardRev = BigInt(br)
  }
  noteBoardGap(run, source)
}

export function relayBoardApply(
  run: WorldRun,
): RelayBoardApplyContext | undefined {
  const guard = run.relayBoardGuard
  const localPlayerId = run.playerRef.current.id
  if (run.remoteSync.profile === 'relay') {
    return {
      localPlayerId,
      pendingLocalCommit: guard.pendingLocalCommit,
    }
  }
  if (guard.minWireBoardRev === 0n || guard.pendingLocalCommit.size === 0) {
    return undefined
  }
  return {
    localPlayerId,
    pendingLocalCommit: guard.pendingLocalCommit,
    keepUntilBoardRev: guard.minWireBoardRev,
  }
}
