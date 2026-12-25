import type { MotionPacket, MotionSenderOptions } from '../motion/sender.ts'
import type { Placement } from '../placement/types.ts'
import type { BuiltGeometry, LocalDrag } from '../models.ts'

export type LocalInputSend = {
  sendCursor: (packet: MotionPacket) => void
  sendClaim: (
    pieceIndices: number[],
    anchorPieceIndex: number,
    clientClaimId: bigint,
  ) => void
  sendMerge: (input: {
    movingGroupId: number
    targetGroupId: number
    movingMembers: number[]
    targetMembers: number[]
    movingAnchorXQ: number
    movingAnchorYQ: number
    clientMergeId: bigint
  }) => void
  sendMoveHeld: (input: {
    anchorPieceIndex: number
    groupId: number
    members: number[]
    packet: MotionPacket
  }) => void
  sendRelease: (placements: Placement[], memberIds: readonly string[]) => void
  sendReleaseEmpty: () => void
  sendRotate: (input: {
    anchorPieceIndex: number
    groupId: number
    quarterTurns: number
  }) => void
}

export type LocalInputRefs = {
  built: () => BuiltGeometry | null
  resting: () => Placement[] | null
  localDrag: {
    get: () => LocalDrag | null
    set: (value: LocalDrag | null) => void
  }
  playerId: () => string
  applyBoard: (placements: Placement[]) => void
  noteUnconfirmedHold: (claimId: bigint, before: Placement[]) => void
}

/**
 * Outbound cursor/drag reporting. Encoding to wire samples is the caller's job
 * via `send*` wrappers (play layer).
 */
export type LocalInputOptions = {
  /** Relay profile: more frequent cursor uplink so observer wire tracks live pointer. */
  cursorMotion?: Partial<MotionSenderOptions>
  /** Relay: force a cursor packet on each throttled pointer sample (not only on curve error). */
  relayCursorUplink?: boolean
}
