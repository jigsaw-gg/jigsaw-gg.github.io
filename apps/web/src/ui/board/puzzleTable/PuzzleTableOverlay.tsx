import type { UntangleVoteState } from '../../../play/untangle.ts'
import {
  assembledEdgeGroup,
  type FixEdgeVoteState,
} from '../../../play/fixEdge.ts'
import type { HoldView } from '../../../play/holds.ts'
import type { ReleaseHoldVoteState } from '../../../play/releaseHold.ts'
import type { Placement } from '../../../world/placement/index.ts'
import { UntangleButton } from '../untangle/UntangleButton.tsx'
import { UntangleVoteDialog } from '../untangle/UntangleVoteDialog.tsx'
import { UntangleVoteOverlay } from '../untangle/UntangleVoteOverlay.tsx'
import { UntangleVoteResult } from '../untangle/UntangleVoteResult.tsx'
import { useUntangleVoteUi } from '../untangle/useUntangleVoteUi.ts'
import { ReleaseHoldPrompt } from '../holds/ReleaseHoldPrompt.tsx'
import { ReleaseHoldVoteDialog } from '../holds/ReleaseHoldVoteDialog.tsx'
import { ReleaseHoldVoteResult } from '../holds/ReleaseHoldVoteResult.tsx'
import { FixEdgeButton } from '../fixEdge/FixEdgeButton.tsx'
import { FixEdgeVoteDialog } from '../fixEdge/FixEdgeVoteDialog.tsx'
import { FixEdgeVoteResult } from '../fixEdge/FixEdgeVoteResult.tsx'
import { PlayerRoster } from '../playerRoster/PlayerRoster.tsx'
import { SoundToggle } from '../sound/SoundToggle.tsx'
import { TableSettings } from '../tableBackground/TableSettings.tsx'
import type {
  ImageContrast,
  TableBackgroundPref,
} from '../tableBackground/tableBackgroundPref.ts'
import type { AdaptiveBackgroundState } from '../tableBackground/useAdaptiveBackground.ts'

export function PuzzleTableOverlay({
  active,
  placements,
  cols,
  rows,
  players,
  selfId,
  creatorPlayerId,
  untangleVote,
  untangleAnimating,
  onUntangle,
  onUntangleVote,
  onUntangleVeto,
  onUntangleConfig,
  promptHold,
  releaseHoldVote,
  onReleaseHold,
  onReleaseHoldVote,
  onReleaseHoldVeto,
  onReleasePromptClear,
  fixEdgeVote,
  edgeFixed,
  onFixEdge,
  onFixEdgeVote,
  onFixEdgeVeto,
  soundEnabled,
  onSoundToggle,
  tablePref,
  onTablePref,
  contrast,
  extras,
  adaptive,
}: {
  active: boolean
  placements: Placement[]
  cols: number
  rows: number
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
  promptHold: HoldView | null
  releaseHoldVote: ReleaseHoldVoteState
  onReleaseHold: (groupId: number, anchorPieceIndex: number) => void
  onReleaseHoldVote: (approve: boolean) => void
  onReleaseHoldVeto: (approve: boolean) => void
  onReleasePromptClear: () => void
  fixEdgeVote: FixEdgeVoteState
  edgeFixed: boolean
  onFixEdge: () => void
  onFixEdgeVote: (approve: boolean) => void
  onFixEdgeVeto: (approve: boolean) => void
  soundEnabled: boolean
  onSoundToggle: () => void
  tablePref: TableBackgroundPref
  onTablePref: (pref: TableBackgroundPref) => void
  contrast: ImageContrast
  extras: readonly string[]
  adaptive: AdaptiveBackgroundState
}) {
  const untangleUi = useUntangleVoteUi(untangleVote, selfId)
  return (
    <>
      <PlayerRoster players={players} />
      <div
        className="play-untangle"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <UntangleButton
          disabled={
            untangleVote.phase === 'open' ||
            fixEdgeVote.phase === 'open' ||
            untangleAnimating
          }
          onClick={onUntangle}
        />
      </div>
      {assembledEdgeGroup(placements, cols, rows) &&
      !edgeFixed &&
      fixEdgeVote.phase !== 'open' ? (
        <div
          className="play-fix-edge"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <FixEdgeButton
            disabled={
              untangleVote.phase === 'open' || untangleAnimating || !active
            }
            onClick={onFixEdge}
          />
        </div>
      ) : null}
      <SoundToggle enabled={soundEnabled} onToggle={onSoundToggle} />
      <TableSettings
        pref={tablePref}
        onChange={onTablePref}
        contrast={contrast}
        extras={extras}
        adaptive={adaptive}
        untangleConfig={untangleVote.config}
        canEditUntangle={
          selfId === (untangleVote.creatorPlayerId || creatorPlayerId)
        }
        onUntangleConfig={onUntangleConfig}
      />
      {untangleUi.showOverlay ? (
        <UntangleVoteOverlay
          interactive={untangleUi.voteLive}
          onOpen={untangleUi.openModal}
          onDismiss={untangleUi.dismiss}
        />
      ) : null}
      <UntangleVoteDialog
        vote={untangleUi.displayVote}
        open={untangleUi.showModal}
        live={untangleUi.voteLive}
        selfId={selfId}
        players={players}
        onVote={onUntangleVote}
        onVeto={onUntangleVeto}
        onClose={untangleUi.canDismissModal ? untangleUi.dismiss : undefined}
      />
      <UntangleVoteResult vote={untangleUi.displayVote} />
      {promptHold ? (
        <ReleaseHoldPrompt
          holderName={
            players.find((player) => player.id === promptHold.playerId)?.name ||
            promptHold.playerId
          }
          canVote={selfId !== promptHold.playerId}
          onVote={() => {
            onReleaseHold(promptHold.groupId, promptHold.anchorPieceIndex)
            onReleasePromptClear()
          }}
        />
      ) : null}
      <ReleaseHoldVoteDialog
        vote={releaseHoldVote}
        selfId={selfId}
        players={players}
        onVote={onReleaseHoldVote}
        onVeto={onReleaseHoldVeto}
      />
      <ReleaseHoldVoteResult vote={releaseHoldVote} />
      <FixEdgeVoteDialog
        vote={fixEdgeVote}
        selfId={selfId}
        players={players}
        onVote={onFixEdgeVote}
        onVeto={onFixEdgeVeto}
      />
      <FixEdgeVoteResult vote={fixEdgeVote} />
    </>
  )
}
