import type { PieceState } from '../network/gen/game_pb.ts'

export function pieceWireRevIsStale(
  pieceRevByIndex: Map<number, number>,
  pieceIndex: number,
  rev: number,
): boolean {
  const prev = pieceRevByIndex.get(pieceIndex)
  if (prev === undefined) return false
  return rev >>> 0 < prev >>> 0
}

export type RelayBoardGuard = {
  /** Reject wire with `boardRev` below this until caught up (set on local release). */
  minWireBoardRev: bigint
  /** Piece indices released locally; cleared when wire shows our `last_commit_player_id`. */
  pendingLocalCommit: Set<number>
}

export function createRelayBoardGuard(): RelayBoardGuard {
  return { minWireBoardRev: 0n, pendingLocalCommit: new Set() }
}

export function resetRelayBoardGuard(guard: RelayBoardGuard): void {
  guard.minWireBoardRev = 0n
  guard.pendingLocalCommit.clear()
}

export function noteRelayLocalRelease(
  guard: RelayBoardGuard,
  pieceIndices: readonly number[],
  lastAppliedBoardRev: bigint,
): bigint {
  for (const index of pieceIndices) {
    guard.pendingLocalCommit.add(index)
  }
  // Each local release bumps the server board rev once. A second release
  // before that bump lands has to wait for both bumps, or the first
  // post-release tick (still the previous drop) would win.
  const fromBoard = (lastAppliedBoardRev >= 0n ? lastAppliedBoardRev : 0n) + 1n
  const fromPending =
    guard.minWireBoardRev > 0n ? guard.minWireBoardRev + 1n : 0n
  guard.minWireBoardRev = fromBoard > fromPending ? fromBoard : fromPending
  return guard.minWireBoardRev
}

/** Drop the release hold once wire board rev includes this commit. */
export function clearReleaseFloorIfCaughtUp(
  guard: RelayBoardGuard,
  boardRev: bigint,
): void {
  if (guard.minWireBoardRev === 0n || boardRev < guard.minWireBoardRev) return
  guard.pendingLocalCommit.clear()
  guard.minWireBoardRev = 0n
}

export function relayWireBoardRevStale(
  guard: RelayBoardGuard,
  boardRev: bigint,
): boolean {
  return guard.minWireBoardRev > 0n && boardRev < guard.minWireBoardRev
}

/** Keep local placement when relay wire does not yet attribute this piece to us. */
export function relayKeepLocalPlacement(
  localPlayerId: string,
  pieceIndex: number,
  state: PieceState,
  pendingLocalCommit: ReadonlySet<number>,
  pieceRevByIndex: Map<number, number>,
): boolean {
  if (!pendingLocalCommit.has(pieceIndex)) return false
  const committer = state.lastCommitPlayerId?.trim() ?? ''
  if (committer !== localPlayerId) return true
  return pieceWireRevIsStale(pieceRevByIndex, pieceIndex, state.rev)
}

export function reconcileRelayPendingCommits(
  pieces: readonly PieceState[],
  localPlayerId: string,
  guard: RelayBoardGuard,
  pieceRevByIndex: Map<number, number>,
): void {
  for (const piece of pieces) {
    if (piece.lastCommitPlayerId !== localPlayerId) continue
    if (!guard.pendingLocalCommit.has(piece.pieceIndex)) continue
    pieceRevByIndex.set(piece.pieceIndex, piece.rev >>> 0)
    guard.pendingLocalCommit.delete(piece.pieceIndex)
  }
  if (guard.minWireBoardRev > 0n && guard.pendingLocalCommit.size === 0) {
    guard.minWireBoardRev = 0n
  }
}
