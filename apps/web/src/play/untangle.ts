import {
  UntangleVoteChoice,
  UntangleVotePhase,
  UntangleVoteResolution,
  type UntangleVoteUpdate,
  type Welcome,
} from '../network/gen/game_pb.ts'

export type UntangleVotePhaseName = 'idle' | 'open' | 'passed' | 'failed'

export type UntangleVoteResolutionName = 'none' | 'tally' | 'timeout' | 'veto'

export interface UntangleVoteConfigState {
  approvalPercent: number
  timeoutMs: number
}

export interface UntangleBallot {
  playerId: string
  approve: boolean
}

export type UntangleVoteChoiceName = 'pending' | 'yes' | 'no'

export interface UntangleVoterState {
  playerId: string
  displayName: string
  choice: UntangleVoteChoiceName
}

export interface UntangleVoteState {
  phase: UntangleVotePhaseName
  requestId: string
  initiatorPlayerId: string
  ballots: UntangleBallot[]
  voters: UntangleVoterState[]
  eligibleCount: number
  yesNeeded: number
  config: UntangleVoteConfigState
  creatorPlayerId: string
  deadlineMs: number
  resolution: UntangleVoteResolutionName
}

export const DEFAULT_UNTANGLE_CONFIG: UntangleVoteConfigState = {
  approvalPercent: 80,
  timeoutMs: 60_000,
}

export const IDLE_UNTANGLE_VOTE: UntangleVoteState = {
  phase: 'idle',
  requestId: '',
  initiatorPlayerId: '',
  ballots: [],
  voters: [],
  eligibleCount: 0,
  yesNeeded: 0,
  config: DEFAULT_UNTANGLE_CONFIG,
  creatorPlayerId: '',
  deadlineMs: 0,
  resolution: 'none',
}

function choiceName(choice: UntangleVoteChoice): UntangleVoteChoiceName {
  if (choice === UntangleVoteChoice.YES) return 'yes'
  if (choice === UntangleVoteChoice.NO) return 'no'
  return 'pending'
}

function resolutionName(
  resolution: UntangleVoteResolution,
): UntangleVoteResolutionName {
  if (resolution === UntangleVoteResolution.TALLY) return 'tally'
  if (resolution === UntangleVoteResolution.TIMEOUT) return 'timeout'
  if (resolution === UntangleVoteResolution.VETO) return 'veto'
  return 'none'
}

function phaseName(phase: UntangleVotePhase): UntangleVotePhaseName {
  if (phase === UntangleVotePhase.OPEN) return 'open'
  if (phase === UntangleVotePhase.PASSED) return 'passed'
  if (phase === UntangleVotePhase.FAILED) return 'failed'
  return 'idle'
}

export function voteFromProto(
  update: UntangleVoteUpdate | undefined | null,
  fallbackCreator = '',
): UntangleVoteState {
  if (!update) {
    return { ...IDLE_UNTANGLE_VOTE, creatorPlayerId: fallbackCreator }
  }
  return {
    phase: phaseName(update.phase),
    requestId: update.requestId,
    initiatorPlayerId: update.initiatorPlayerId,
    ballots: update.ballots.map((ballot) => ({
      playerId: ballot.playerId,
      approve: ballot.approve,
    })),
    voters: update.voters.map((voter) => ({
      playerId: voter.playerId,
      displayName: voter.displayName,
      choice: choiceName(voter.choice),
    })),
    eligibleCount: update.eligibleCount,
    yesNeeded: update.yesNeeded,
    config: {
      approvalPercent:
        update.config?.approvalPercent ||
        DEFAULT_UNTANGLE_CONFIG.approvalPercent,
      timeoutMs: update.config?.timeoutMs || DEFAULT_UNTANGLE_CONFIG.timeoutMs,
    },
    creatorPlayerId: update.creatorPlayerId || fallbackCreator,
    deadlineMs: Number(update.deadlineMs),
    resolution: resolutionName(update.resolution),
  }
}

export function voteFromWelcome(welcome: Welcome): UntangleVoteState {
  const fromVote = voteFromProto(welcome.untangleVote, welcome.creatorPlayerId)
  if (welcome.untangleVote) return fromVote
  return {
    ...fromVote,
    creatorPlayerId: welcome.creatorPlayerId,
    config: {
      approvalPercent:
        welcome.untangleVoteConfig?.approvalPercent ||
        DEFAULT_UNTANGLE_CONFIG.approvalPercent,
      timeoutMs:
        welcome.untangleVoteConfig?.timeoutMs ||
        DEFAULT_UNTANGLE_CONFIG.timeoutMs,
    },
  }
}
