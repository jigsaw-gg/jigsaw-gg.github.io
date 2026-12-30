import { useState, type ReactNode } from 'react'
import type { PuzzleSetup } from '../../../play/session.ts'
import { holdIsOverdue, type HoldView } from '../../../play/holds.ts'
import type { ReleaseHoldVoteState } from '../../../play/releaseHold.ts'
import type { UntangleVoteState } from '../../../play/untangle.ts'
import { UntangleButton } from '../untangle/UntangleButton.tsx'
import { UntangleVoteDialog } from '../untangle/UntangleVoteDialog.tsx'
import { UntangleVoteOverlay } from '../untangle/UntangleVoteOverlay.tsx'
import { UntangleVoteResult } from '../untangle/UntangleVoteResult.tsx'
import { useUntangleVoteUi } from '../untangle/useUntangleVoteUi.ts'
import { ReleaseHoldPrompt } from '../holds/ReleaseHoldPrompt.tsx'
import { ReleaseHoldVoteDialog } from '../holds/ReleaseHoldVoteDialog.tsx'
import { ReleaseHoldVoteResult } from '../holds/ReleaseHoldVoteResult.tsx'
import type { RemoteCursor } from '../../../play/useGameWorld.ts'
import { nearIncludes, type Placement } from '../../../world/placement/index.ts'
import type { WireTraceTrack } from '../../../world/wireTraceBuffer.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { useDevModeEnabled } from '../../useDevMode.ts'
import { pieceAtPoint } from './cheatNeighbors.ts'
import { PlayerRoster } from '../playerRoster/PlayerRoster.tsx'
import { SoundToggle } from '../sound/SoundToggle.tsx'
import { useConnectSound } from '../sound/useConnectSound.ts'
import { useFinishSound } from '../sound/useFinishSound.ts'
import { useSoundPref } from '../sound/useSoundPref.ts'
import { TableSettings } from '../tableBackground/TableSettings.tsx'
import { useTableBackground } from '../tableBackground/useTableBackground.ts'
import { HiddenPieceArrows } from './HiddenPieceArrows.tsx'
import { PuzzleTableChrome } from './PuzzleTableChrome.tsx'
import { PuzzleTableWorld } from './PuzzleTableWorld.tsx'
import { paintPlacements } from './puzzleTableTurnAnim.ts'
import { useRevealHiddenPieces } from './useRevealHiddenPieces.ts'
import { usePuzzleTableBoard } from './usePuzzleTableBoard.ts'
import { usePuzzleTableGestures } from './usePuzzleTableGestures.ts'
import { usePuzzleTableInteraction } from './usePuzzleTableInteraction.ts'
import { usePuzzleTableLifecycle } from './usePuzzleTableLifecycle.ts'
import { usePuzzleTableTurnAnim } from './usePuzzleTableTurnAnim.ts'
import { usePuzzleTableWin } from './usePuzzleTableWin.ts'

export function PuzzleTable({
  setup,
  active,
  placements: sharedPlacements,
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
}) {
  const { messages } = useI18n()
  const untangleUi = useUntangleVoteUi(untangleVote, selfId)
  const devMode = useDevModeEnabled()
  const tableBackground = useTableBackground(setup)
  const sound = useSoundPref()
  const board = usePuzzleTableBoard(setup, sharedPlacements)
  useConnectSound(board.placements, active, sound.enabled)
  useFinishSound(board.placements, active, sound.enabled, setup.seed, won)
  const interaction = usePuzzleTableInteraction(
    board,
    active,
    onPointer,
    onDrag,
    onRotate,
    onDragEnd,
    onDragCancel,
    setup.rotationEnabled,
    untangleAnimating,
  )
  usePuzzleTableLifecycle(
    board,
    interaction,
    active,
    sharedPlacements,
    yieldNonce,
    onPointerGone,
    onDragCancel,
    setup.rotationEnabled,
  )
  usePuzzleTableWin(board, interaction, active, won)
  const [releasePrompt, setReleasePrompt] = useState<HoldView | null>(null)
  const promptHold =
    releasePrompt &&
    releaseHoldVote.phase !== 'open' &&
    holds.some(
      (hold) =>
        hold.groupId === releasePrompt.groupId &&
        hold.playerId === releasePrompt.playerId,
    )
      ? releasePrompt
      : null
  usePuzzleTableGestures(board, interaction)

  const {
    model,
    layout,
    image,
    failed,
    placements,
    cheatShapes,
    area,
    view,
    viewportRef,
  } = board
  const turnVisuals = usePuzzleTableTurnAnim(
    placements,
    layout.cellW,
    layout.cellH,
    yieldNonce,
  )
  const painted = paintPlacements(placements, turnVisuals)
  const revealHiddenPieces = useRevealHiddenPieces(
    board,
    interaction,
    painted,
    layout,
    area,
  )
  const {
    finishDrag,
    onViewportPointerDown,
    onViewportPointerMoveCapture,
    onPointerDown,
    onPointerMove,
    endPan,
    maybeTurnFromTap,
    onViewportContextMenu,
  } = interaction.tableActions

  function onPiecePointerDown(
    event: React.PointerEvent<HTMLCanvasElement>,
    id: string,
  ) {
    const placement = board.placementsRef.current.find(
      (piece) => piece.id === id,
    )
    const hold = placement
      ? holds.find((item) => item.group === placement.group)
      : undefined
    if (
      hold &&
      hold.playerId !== selfId &&
      holdIsOverdue(hold, serverTimeMs) &&
      releaseHoldVote.phase !== 'open'
    ) {
      event.preventDefault()
      event.stopPropagation()
      setReleasePrompt(hold)
      return
    }
    onPointerDown(event, id)
  }

  function onPointerUp(event: React.PointerEvent<HTMLCanvasElement>) {
    const drag = interaction.dragRef.current
    if (!drag || event.pointerId !== drag.pointerId) return
    maybeTurnFromTap(event)
    if (interaction.dragRef.current?.pointerId === event.pointerId) {
      finishDrag(true)
    }
  }

  function onCheatPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!devMode || !interaction.cheat) return
    if (!cheatPointerOverBoard(event.clientX, event.clientY)) {
      interaction.setCheatHoverId(null)
      return
    }
    const viewport = board.viewportRef.current
    const camera = board.viewRef.current
    if (!viewport || !camera || camera.zoom === 0) {
      interaction.setCheatHoverId(null)
      return
    }
    const rect = viewport.getBoundingClientRect()
    const worldX = (event.clientX - rect.left - camera.x) / camera.zoom
    const worldY = (event.clientY - rect.top - camera.y) / camera.zoom
    const dragging = interaction.dragRef.current?.group
    const next = pieceAtPoint(
      worldX,
      worldY,
      board.placementsRef.current,
      interaction.offsetsRef.current,
      board.cheatShapes,
      layout.cellW,
      layout.cellH,
      (id) => {
        const placement = board.placementsRef.current.find(
          (piece) => piece.id === id,
        )
        if (!placement) return 0
        if (
          placement.group === dragging ||
          placement.group === interaction.frontGroup ||
          raisedGroups.includes(placement.group)
        ) {
          return 3
        }
        if (nearIncludes(interaction.near, placement.id)) {
          return 2
        }
        return 1
      },
      board.cheatPaintOrder,
    )
    interaction.setCheatHoverId(next)
  }

  const viewportClass = [
    'play-viewport',
    interaction.panning ? 'play-viewport--panning' : '',
    interaction.boardLocked ? 'play-viewport--won' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div
      className={active ? 'play-mode' : 'play-mode play-mode--inactive'}
      inert={!active}
    >
      <div
        ref={viewportRef}
        className={viewportClass}
        role="application"
        aria-label={messages.play.playArea}
        data-zoom={view.zoom}
        onPointerDown={onViewportPointerDown}
        onPointerMoveCapture={onViewportPointerMoveCapture}
        onPointerMove={onCheatPointerMove}
        onPointerUp={endPan}
        onPointerCancel={endPan}
        onPointerLeave={() => {
          interaction.clearMouse()
          onPointerGone()
          interaction.setCheatHoverId(null)
        }}
        onAuxClick={(event) => event.preventDefault()}
        onContextMenu={onViewportContextMenu}
      >
        {failed ? (
          <p className="banner banner--error">{messages.play.imageError}</p>
        ) : (
          <PuzzleTableWorld
            model={model}
            image={image}
            layout={layout}
            view={view}
            area={area}
            placements={placements}
            offsets={interaction.offsets}
            turnVisuals={turnVisuals}
            near={interaction.near}
            pulses={interaction.pulses}
            frontGroup={interaction.frontGroup}
            raisedGroups={raisedGroups}
            dragGroup={interaction.dragGroup}
            padGroup={interaction.padGroup}
            padHoverGroup={interaction.padHoverGroup}
            onPointerDown={onPiecePointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            devMode={devMode}
            showWireTracks={showWireTracks}
            wireTracks={wireTracks}
            cheat={interaction.cheat}
            cheatHoverId={interaction.cheatHoverId}
            cheatShapes={cheatShapes}
            cursors={cursors}
            holds={holds}
            players={players}
            fieldStyle={tableBackground.fieldStyle}
            adaptive={tableBackground.adaptive}
          />
        )}
        <HiddenPieceArrows
          viewportRef={viewportRef}
          view={view}
          placements={painted}
          offsets={interaction.offsets}
          cellW={layout.cellW}
          cellH={layout.cellH}
          enabled={active && !interaction.boardLocked && !failed}
          onReveal={revealHiddenPieces}
        />
        <PuzzleTableChrome
          padPointer={interaction.padPointer}
          padHoverGroup={interaction.padHoverGroup}
          gamepadBlink={interaction.gamepadBlink}
          celebrating={interaction.celebrating}
          gamepadConnected={interaction.gamepadConnected}
          gamepadHelpOpen={interaction.gamepadHelpOpen}
          rotationEnabled={setup.rotationEnabled}
          helpOpenRef={interaction.helpOpenRef}
          setGamepadHelpOpen={interaction.setGamepadHelpOpen}
          devMode={devMode}
          showWireTracks={showWireTracks}
          onWireTracksPrefChange={onWireTracksPrefChange}
          cheat={interaction.cheat}
          setCheat={interaction.setCheat}
          setCheatHoverId={interaction.setCheatHoverId}
          onLeave={onLeave}
          devSave={devSave}
          panStick={interaction.panStick}
          cruiseStick={interaction.cruiseStick}
          handover={interaction.handover}
        />
        <PlayerRoster players={players} />
        <div
          className="play-untangle"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <UntangleButton
            disabled={untangleVote.phase === 'open' || untangleAnimating}
            onClick={onUntangle}
          />
        </div>
        <SoundToggle enabled={sound.enabled} onToggle={sound.toggle} />
        <TableSettings
          pref={tableBackground.pref}
          onChange={tableBackground.setPref}
          contrast={tableBackground.contrast}
          extras={tableBackground.extras}
          adaptive={tableBackground.adaptive}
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
              players.find((player) => player.id === promptHold.playerId)
                ?.name || promptHold.playerId
            }
            canVote={selfId !== promptHold.playerId}
            onVote={() => {
              onReleaseHold(promptHold.groupId, promptHold.anchorPieceIndex)
              setReleasePrompt(null)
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
      </div>
    </div>
  )
}

const CHEAT_CHROME =
  '.play-dev-toggles, .play-mode__leave, .play-mode__save, .play-mode__fullscreen, .gamepad-help, .play-settings, .play-sound, .play-roster, .play-untangle, .untangle-vote, .untangle-vote-banner, .untangle-result, .release-hold-prompt, .table-background, .play-hidden-arrows'

/** True when the pointer is over the board, including through a piece canvas. */
function cheatPointerOverBoard(clientX: number, clientY: number): boolean {
  const stack = document.elementsFromPoint(clientX, clientY)
  for (const el of stack) {
    if (!(el instanceof Element)) continue
    if (el.closest(CHEAT_CHROME)) return false
    if (el.closest('.play-world')) return true
  }
  return false
}
