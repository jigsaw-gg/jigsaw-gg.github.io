import type {
  ReleaseHoldVoteUpdate,
  UntangleVoteUpdate,
  Welcome,
} from '../network/gen/game_pb.ts'
import {
  voteFromProto,
  type UntangleVoteState,
} from './untangle.ts'

export type ReleaseHoldVoteState = UntangleVoteState & {
  groupId: number
  anchorPieceIndex: number
  holderPlayerId: string
}

export const IDLE_RELEASE_HOLD_VOTE: ReleaseHoldVoteState = {
  ...voteFromProto(undefined),
  groupId: 0,
  anchorPieceIndex: 0,
  holderPlayerId: '',
}

export function releaseHoldVoteFromProto(
  update: ReleaseHoldVoteUpdate | undefined,
  fallbackCreator = '',
): ReleaseHoldVoteState {
  const base = voteFromProto(
    update as UntangleVoteUpdate | undefined,
    fallbackCreator,
  )
  if (!update) {
    return { ...IDLE_RELEASE_HOLD_VOTE, creatorPlayerId: fallbackCreator }
  }
  return {
    ...base,
    groupId: update.groupId,
    anchorPieceIndex: update.anchorPieceIndex,
    holderPlayerId: update.holderPlayerId,
  }
}

export function releaseHoldVoteFromWelcome(
  welcome: Welcome,
): ReleaseHoldVoteState {
  return releaseHoldVoteFromProto(
    welcome.releaseHoldVote,
    welcome.creatorPlayerId,
  )
}
