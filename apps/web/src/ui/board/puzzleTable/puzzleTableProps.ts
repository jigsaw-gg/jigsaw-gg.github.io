import type { ReactNode } from 'react'
import type { PuzzleSetup } from '../../../play/session.ts'
import type { UntangleVoteState } from '../../../play/untangle.ts'
import type { FixEdgeVoteState } from '../../../play/fixEdge.ts'
import type { HoldView } from '../../../play/holds.ts'
import type { ReleaseHoldVoteState } from '../../../play/releaseHold.ts'
import type { RemoteCursor } from '../../../play/useGameWorld.ts'
import type { Placement } from '../../../world/placement/index.ts'
import type { WireTraceTrack } from '../../../world/wireTraceBuffer.ts'

export type PuzzleTablePlayer = {
  id: string
  name: string
  self: boolean
  connections: number
}

export type PuzzleTableProps = {
  setup: PuzzleSetup
  active: boolean
  placements: Placement[]
  cursors: readonly RemoteCursor[]
  raisedGroups: readonly string[]
  yieldNonce: number
  onLeave: () => void
  onPointer: (x: number, y: number) => void
  onPointerGone: () => void
  onDrag: (placements: Placement[], anchorId: string) => void
  onRotate: (anchorId: string, quarterTurns: number) => void
  onDragEnd: (placements: Placement[]) => void
  onDragCancel: () => void
  showWireTracks?: boolean
  wireTracks?: readonly WireTraceTrack[]
  onWireTracksPrefChange?: (enabled: boolean) => void
  devSave?: ReactNode
  players: readonly PuzzleTablePlayer[]
  selfId: string
  creatorPlayerId: string
  untangleVote: UntangleVoteState
  untangleAnimating: boolean
  onUntangle: () => void
  onUntangleVote: (approve: boolean) => void
  onUntangleVeto: (approve: boolean) => void
  onUntangleConfig: (approvalPercent: number, timeoutMs: number) => void
  holds: readonly HoldView[]
  won: boolean
  serverTimeMs: number
  releaseHoldVote: ReleaseHoldVoteState
  onReleaseHold: (groupId: number, anchorPieceIndex: number) => void
  onReleaseHoldVote: (approve: boolean) => void
  onReleaseHoldVeto: (approve: boolean) => void
  fixEdgeVote: FixEdgeVoteState
  edgeFixed: boolean
  edgeGroup: string | null
  onFixEdge: () => void
  onFixEdgeVote: (approve: boolean) => void
  onFixEdgeVeto: (approve: boolean) => void
}
