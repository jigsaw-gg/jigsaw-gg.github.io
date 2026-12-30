import type { ReactNode } from 'react'
import type { PuzzleSetup } from '../../../play/session.ts'
import type { HoldView } from '../../../play/holds.ts'
import type { ReleaseHoldVoteState } from '../../../play/releaseHold.ts'
import type { UntangleVoteState } from '../../../play/untangle.ts'
import type { FixEdgeVoteState } from '../../../play/fixEdge.ts'
import type { RemoteCursor } from '../../../play/useGameWorld.ts'
import type { Placement } from '../../../world/placement/index.ts'
import type { WireTraceTrack } from '../../../world/wireTraceBuffer.ts'
import { PuzzleTable } from './PuzzleTable.tsx'

export function PuzzleBoard({
  setup,
  active,
  placements,
  cursors,
  raisedGroups,
  yieldNonce,
  onLeave,
  onPointer,
  onPointerGone,
  onDrag,
  onRotate,
  onDragEnd,
  onDragCancel,
  showWireTracks,
  wireTracks,
  onWireTracksPrefChange,
  devSave,
  players,
  selfId,
  creatorPlayerId,
  untangleVote,
  untangleAnimating,
  onUntangle,
  onUntangleVote,
  onUntangleVeto,
  onUntangleConfig,
  holds,
  won,
  serverTimeMs,
  releaseHoldVote,
  onReleaseHold,
  onReleaseHoldVote,
  onReleaseHoldVeto,
  fixEdgeVote,
  edgeFixed,
  edgeGroup,
  onFixEdge,
  onFixEdgeVote,
  onFixEdgeVeto,
}: {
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
  players: readonly {
    id: string
    name: string
    self: boolean
    connections: number
  }[]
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
}) {
  return (
    <PuzzleTable
      key={`${setup.seed}:${setup.pieceCount}:${setup.imageWidth}:${setup.imageHeight}`}
      setup={setup}
      active={active}
      placements={placements}
      cursors={cursors}
      raisedGroups={raisedGroups}
      yieldNonce={yieldNonce}
      onLeave={onLeave}
      onPointer={onPointer}
      onPointerGone={onPointerGone}
      onDrag={onDrag}
      onRotate={onRotate}
      onDragEnd={onDragEnd}
      onDragCancel={onDragCancel}
      showWireTracks={showWireTracks}
      wireTracks={wireTracks}
      onWireTracksPrefChange={onWireTracksPrefChange}
      devSave={devSave}
      players={players}
      selfId={selfId}
      creatorPlayerId={creatorPlayerId}
      untangleVote={untangleVote}
      untangleAnimating={untangleAnimating}
      onUntangle={onUntangle}
      onUntangleVote={onUntangleVote}
      onUntangleVeto={onUntangleVeto}
      onUntangleConfig={onUntangleConfig}
      holds={holds}
      won={won}
      serverTimeMs={serverTimeMs}
      releaseHoldVote={releaseHoldVote}
      onReleaseHold={onReleaseHold}
      onReleaseHoldVote={onReleaseHoldVote}
      onReleaseHoldVeto={onReleaseHoldVeto}
      fixEdgeVote={fixEdgeVote}
      edgeFixed={edgeFixed}
      edgeGroup={edgeGroup}
      onFixEdge={onFixEdge}
      onFixEdgeVote={onFixEdgeVote}
      onFixEdgeVeto={onFixEdgeVeto}
    />
  )
}
