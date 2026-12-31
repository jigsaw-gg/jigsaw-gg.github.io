import type { FixEdgeVoteUpdate, Welcome } from '../network/gen/game_pb.ts'
import {
  IDLE_UNTANGLE_VOTE,
  voteFromProto,
  type UntangleVoteState,
} from './untangle.ts'
import type { Placement } from '../world/placement/index.ts'

export type FixEdgeVoteState = UntangleVoteState & {
  autostarted: boolean
}

export const IDLE_FIX_EDGE_VOTE: FixEdgeVoteState = {
  ...IDLE_UNTANGLE_VOTE,
  autostarted: false,
}

export function fixEdgeVoteFromProto(
  update: FixEdgeVoteUpdate | undefined,
  fallbackCreator = '',
): FixEdgeVoteState {
  return {
    ...voteFromProto(
      update as Parameters<typeof voteFromProto>[0],
      fallbackCreator,
    ),
    autostarted: Boolean(update?.autostarted),
  }
}

export function fixEdgeVoteFromWelcome(welcome: Welcome): FixEdgeVoteState {
  return fixEdgeVoteFromProto(welcome.fixEdgeVote, welcome.creatorPlayerId)
}

export function isBorderPlacement(
  piece: Pick<Placement, 'col' | 'row'>,
  cols: number,
  rows: number,
): boolean {
  return (
    piece.row === 0 ||
    piece.col === 0 ||
    piece.row === rows - 1 ||
    piece.col === cols - 1
  )
}

/** Group id of the completed border, or null when the frame is incomplete. */
export function assembledEdgeGroup(
  placements: readonly Placement[],
  cols: number,
  rows: number,
): string | null {
  let group: string | null = null
  let sawBorder = false
  for (const piece of placements) {
    if (!isBorderPlacement(piece, cols, rows)) continue
    sawBorder = true
    if (group === null) group = piece.group
    else if (piece.group !== group) return null
  }
  return sawBorder ? group : null
}
