import { grabPickAtRest } from '../grabPresentation.ts'
import { normalizeTurns, turnVector } from '../placement/rotation.ts'
import type { Placement } from '../placement/types.ts'
import type { RemotePresentationPhase } from '../models.ts'
import {
  paintRemoteCursors,
  SETTLE_PX,
  type PaintFrameInput,
} from './paintCursors.ts'

/** Painted cursor at the rest pick point — attach hold overlay. */
const GRAB_COMMIT_PX = 28
/** After settle, only chase wire when it is already near the painted cursor. */
const WIRE_HANDOFF_PX = 96

/** Observer-painted remote hold anchor (for OTEL / OpenObserve). */
export type RemotePiecePoseOtel = {
  playerId: string
  anchorId: string
  presentationPhase: RemotePresentationPhase['kind'] | 'none'
  cursorX: number
  cursorY: number
  offsetX: number
  offsetY: number
  x: number
  y: number
  restX: number
  restY: number
  gapPx: number
  /** How far painted anchor is from cursor+offset (0 when glued). */
  glueGapPx: number
}

export function composePaintFrame(input: PaintFrameInput): {
  cursors: ReturnType<typeof paintRemoteCursors>['cursors']
  raisedGroups: string[]
  placements: Placement[]
  remoteCursorPoses: ReturnType<typeof paintRemoteCursors>['remoteCursorPoses']
  presentationEvents: {
    playerId: string
    name: 'settling_complete' | 'grab_committed'
    gapPx: number
  }[]
  remotePiecePoses: RemotePiecePoseOtel[]
} {
  const painted = paintRemoteCursors(input)
  const held = paintHeldPieces(input, painted.paintedByPlayer)
  return {
    cursors: painted.cursors,
    raisedGroups: held.raisedGroups,
    placements: held.placements,
    remoteCursorPoses: painted.remoteCursorPoses,
    presentationEvents: held.presentationEvents,
    remotePiecePoses: held.remotePiecePoses,
  }
}

function paintHeldPieces(
  input: PaintFrameInput,
  paintedByPlayer: ReadonlyMap<string, { x: number; y: number }>,
): {
  raisedGroups: string[]
  placements: Placement[]
  presentationEvents: {
    playerId: string
    name: 'settling_complete' | 'grab_committed'
    gapPx: number
  }[]
  remotePiecePoses: RemotePiecePoseOtel[]
} {
  const presentationEvents: {
    playerId: string
    name: 'settling_complete' | 'grab_committed'
    gapPx: number
  }[] = []

  let composed = input.resting.map((p) => ({ ...p }))
  const raised: string[] = []

  const applyHoldOverlay = (
    playerId: string,
    anchorId: string,
    members: readonly string[],
    offsetX: number,
    offsetY: number,
    raiseGroup: string | null,
    heldRotation: number | null,
  ): void => {
    const anchor = composed.find((p) => p.id === anchorId)
    if (!anchor) return
    const painted = paintedByPlayer.get(playerId)
    if (!painted) return
    const heldAnchorX = painted.x + offsetX
    const heldAnchorY = painted.y + offsetY
    if (raiseGroup) raised.push(raiseGroup)
    const memberSet = new Set(members)
    // The resting copy keeps the orientation the group had when it was
    // picked up; swing each member around the anchor by the difference.
    const rotation = heldRotation ?? anchor.rotation
    const turns = normalizeTurns(rotation - anchor.rotation)
    composed = composed.map((piece) => {
      if (!memberSet.has(piece.id)) return piece
      const arm = turnVector(piece.x - anchor.x, piece.y - anchor.y, turns)
      return {
        ...piece,
        x: heldAnchorX + arm.x,
        y: heldAnchorY + arm.y,
        rotation,
      }
    })
  }

  for (const [playerId, phase] of input.presentation) {
    if (phase.kind !== 'approaching_grab') continue
    const painted = paintedByPlayer.get(playerId)
    const restingAnchor = input.resting.find((p) => p.id === phase.anchorId)
    if (!painted || !restingAnchor || !phase.offsetReady) continue
    const pick = grabPickAtRest(restingAnchor, phase.offsetX, phase.offsetY)
    const gapPx = Math.hypot(painted.x - pick.x, painted.y - pick.y)
    if (gapPx > GRAB_COMMIT_PX) continue
    presentationEvents.push({
      playerId,
      name: 'grab_committed',
      gapPx,
    })
    input.presentation.set(playerId, { kind: 'holding' })
    const handoffSmooth = input.remoteCursorSmooth.get(playerId)
    const wire = input.remoteCursors.get(playerId)
    if (handoffSmooth) {
      handoffSmooth.commitPresentedPose(input.now)
      if (wire && !wire.hide) {
        handoffSmooth.setTarget(wire.x, wire.y, input.now)
      }
    }
  }

  for (const [playerId, held] of [...input.remoteHeld.entries()].sort((a, b) =>
    a[0] < b[0] ? 1 : -1,
  )) {
    const phase = input.presentation.get(playerId)?.kind
    if (phase === 'approaching_grab' || phase === 'offset_pending') continue
    applyHoldOverlay(
      playerId,
      held.anchorId,
      held.members,
      held.offsetX,
      held.offsetY,
      held.group,
      held.rotation,
    )
  }

  for (const [playerId, phase] of input.presentation) {
    if (phase.kind !== 'settling') continue
    const restingAnchor = input.resting.find((p) => p.id === phase.anchorId)
    applyHoldOverlay(
      playerId,
      phase.anchorId,
      phase.members,
      phase.offsetX,
      phase.offsetY,
      restingAnchor?.group ?? null,
      restingAnchor?.rotation ?? null,
    )
    const anchor = restingAnchor
    const painted = paintedByPlayer.get(playerId)
    if (!anchor || !painted) continue
    const dx = painted.x + phase.offsetX - anchor.x
    const dy = painted.y + phase.offsetY - anchor.y
    const gapPx = Math.hypot(dx, dy)
    if (gapPx <= SETTLE_PX) {
      presentationEvents.push({
        playerId,
        name: 'settling_complete',
        gapPx,
      })
      input.presentation.set(playerId, { kind: 'tracking' })
      const handoffSmooth = input.remoteCursorSmooth.get(playerId)
      const paintedCursor = paintedByPlayer.get(playerId)
      const wire = input.remoteCursors.get(playerId)
      if (handoffSmooth && paintedCursor) {
        handoffSmooth.commitPresentedPose(input.now)
        if (wire && !wire.hide) {
          const wireGap = Math.hypot(
            wire.x - paintedCursor.x,
            wire.y - paintedCursor.y,
          )
          if (wireGap <= WIRE_HANDOFF_PX) {
            handoffSmooth.setTarget(wire.x, wire.y, input.now)
          }
        }
      }
    }
  }
  if (input.localClaimedGroup) raised.push(input.localClaimedGroup)

  const remotePiecePoses: RemotePiecePoseOtel[] = []

  const pushPiecePose = (
    playerId: string,
    anchorId: string,
    offsetX: number,
    offsetY: number,
    phase: RemotePresentationPhase['kind'] | 'none',
  ): void => {
    const restingAnchor = input.resting.find((p) => p.id === anchorId)
    const paintedAnchor = composed.find((p) => p.id === anchorId)
    const cursor = paintedByPlayer.get(playerId)
    if (!restingAnchor || !paintedAnchor || !cursor) return
    const gapPx = Math.hypot(
      paintedAnchor.x - restingAnchor.x,
      paintedAnchor.y - restingAnchor.y,
    )
    const glueGapPx = Math.hypot(
      paintedAnchor.x - (cursor.x + offsetX),
      paintedAnchor.y - (cursor.y + offsetY),
    )
    remotePiecePoses.push({
      playerId,
      anchorId,
      presentationPhase: phase,
      cursorX: cursor.x,
      cursorY: cursor.y,
      offsetX,
      offsetY,
      x: paintedAnchor.x,
      y: paintedAnchor.y,
      restX: restingAnchor.x,
      restY: restingAnchor.y,
      gapPx,
      glueGapPx,
    })
  }

  for (const [playerId, held] of input.remoteHeld) {
    const presentation = input.presentation.get(playerId)
    const phaseKind = presentation?.kind ?? 'holding'
    const telemetryPhase =
      phaseKind === 'holding'
        ? 'holding'
        : phaseKind === 'approaching_grab'
          ? 'approaching_grab'
          : phaseKind
    const offsetX =
      presentation?.kind === 'approaching_grab'
        ? presentation.offsetX
        : held.offsetX
    const offsetY =
      presentation?.kind === 'approaching_grab'
        ? presentation.offsetY
        : held.offsetY
    pushPiecePose(playerId, held.anchorId, offsetX, offsetY, telemetryPhase)
  }
  for (const [playerId, phase] of input.presentation) {
    if (phase.kind !== 'settling') continue
    pushPiecePose(
      playerId,
      phase.anchorId,
      phase.offsetX,
      phase.offsetY,
      'settling',
    )
  }
  remotePiecePoses.sort((a, b) => a.playerId.localeCompare(b.playerId))

  return {
    raisedGroups: raised,
    placements: composed,
    presentationEvents,
    remotePiecePoses,
  }
}
