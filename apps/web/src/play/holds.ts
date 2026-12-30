import type { HeldGroup } from '../network/gen/game_pb.ts'
import { idFromIndex } from '../world/groups/index.ts'

export const HOLD_DEADLINE_MS = 30_000

export type HoldView = {
  playerId: string
  group: string
  groupId: number
  anchorPieceIndex: number
  memberPieceIndices: number[]
  heldSinceServerMs: number
}

export function holdsFromProto(
  holdings: readonly HeldGroup[],
  cols: number,
): HoldView[] {
  return holdings.map((holding) => ({
    playerId: holding.playerId,
    group: idFromIndex(holding.groupId, cols),
    groupId: holding.groupId,
    anchorPieceIndex: holding.anchorPieceIndex,
    memberPieceIndices: [...holding.memberPieceIndices],
    heldSinceServerMs: Number(holding.heldSinceServerMs),
  }))
}

export function holdIsOverdue(
  hold: HoldView,
  serverTimeMs: number,
): boolean {
  if (hold.heldSinceServerMs <= 0 || serverTimeMs <= 0) return false
  return serverTimeMs - hold.heldSinceServerMs >= HOLD_DEADLINE_MS
}
