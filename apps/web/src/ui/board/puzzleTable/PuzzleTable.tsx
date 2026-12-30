import { useState } from 'react'
import { holdIsOverdue, type HoldView } from '../../../play/holds.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { useDevModeEnabled } from '../../useDevMode.ts'
import {
  cheatHoverPieceId,
  cheatPointerOverBoard,
} from './puzzleTableCheatHover.ts'
import { useConnectSound } from '../sound/useConnectSound.ts'
import { useFinishSound } from '../sound/useFinishSound.ts'
import { useSoundPref } from '../sound/useSoundPref.ts'
import { useTableBackground } from '../tableBackground/useTableBackground.ts'
import { HiddenPieceArrows } from './HiddenPieceArrows.tsx'
import { PuzzleTableChrome } from './PuzzleTableChrome.tsx'
import { PuzzleTableOverlay } from './PuzzleTableOverlay.tsx'
import { PuzzleTableWorld } from './PuzzleTableWorld.tsx'
import { paintPlacements } from './puzzleTableTurnAnim.ts'
import { useRevealHiddenPieces } from './useRevealHiddenPieces.ts'
import { usePuzzleTableBoard } from './usePuzzleTableBoard.ts'
import { usePuzzleTableGestures } from './usePuzzleTableGestures.ts'
import { usePuzzleTableInteraction } from './usePuzzleTableInteraction.ts'
import { usePuzzleTableLifecycle } from './usePuzzleTableLifecycle.ts'
import { usePuzzleTableTurnAnim } from './usePuzzleTableTurnAnim.ts'
import { usePuzzleTableWin } from './usePuzzleTableWin.ts'
import type { PuzzleTableProps } from './puzzleTableProps.ts'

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
  fixEdgeVote,
  edgeFixed,
  edgeGroup,
  onFixEdge,
  onFixEdgeVote,
  onFixEdgeVeto,
}: PuzzleTableProps) {
  const { messages } = useI18n()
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
    edgeFixed ? edgeGroup : null,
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
    interaction.setCheatHoverId(
      cheatHoverPieceId({
        clientX: event.clientX,
        clientY: event.clientY,
        viewport,
        camera,
        placements: board.placementsRef.current,
        offsets: interaction.offsetsRef.current,
        cheatShapes: board.cheatShapes,
        cellW: layout.cellW,
        cellH: layout.cellH,
        dragging: interaction.dragRef.current?.group,
        frontGroup: interaction.frontGroup,
        raisedGroups,
        near: interaction.near,
        cheatPaintOrder: board.cheatPaintOrder,
      }),
    )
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
            fixedGroup={edgeFixed ? edgeGroup : null}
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
        <PuzzleTableOverlay
          active={active}
          placements={placements}
          cols={model.cols}
          rows={model.rows}
          players={players}
          selfId={selfId}
          creatorPlayerId={creatorPlayerId}
          untangleVote={untangleVote}
          untangleAnimating={untangleAnimating}
          onUntangle={onUntangle}
          onUntangleVote={onUntangleVote}
          onUntangleVeto={onUntangleVeto}
          onUntangleConfig={onUntangleConfig}
          promptHold={promptHold}
          releaseHoldVote={releaseHoldVote}
          onReleaseHold={onReleaseHold}
          onReleaseHoldVote={onReleaseHoldVote}
          onReleaseHoldVeto={onReleaseHoldVeto}
          onReleasePromptClear={() => setReleasePrompt(null)}
          fixEdgeVote={fixEdgeVote}
          edgeFixed={edgeFixed}
          onFixEdge={onFixEdge}
          onFixEdgeVote={onFixEdgeVote}
          onFixEdgeVeto={onFixEdgeVeto}
          soundEnabled={sound.enabled}
          onSoundToggle={sound.toggle}
          tablePref={tableBackground.pref}
          onTablePref={tableBackground.setPref}
          contrast={tableBackground.contrast}
          extras={tableBackground.extras}
          adaptive={tableBackground.adaptive}
        />
      </div>
    </div>
  )
}
