import { event } from '../otel/runtime.ts'
import { SESSION_ID_ATTR } from '../otel/attrs.ts'
import type { WorldSyncProfileName } from './syncProfile.ts'
import type { RemoteHeld, RemotePresentationPhase } from './models.ts'
import type { Placement } from './placement/index.ts'

/** Sparse tick edge: remote hold cleared → presentation handoff (observer diagnostics). */
export function emitRemoteReleaseTickEdges(input: {
  sessionId: string
  syncProfile: WorldSyncProfileName
  tickId: number
  boardRev: number
  prevHeld: ReadonlyMap<string, RemoteHeld>
  nextHeld: ReadonlyMap<string, RemoteHeld>
  presentation: ReadonlyMap<string, RemotePresentationPhase>
  resting: readonly Placement[]
}): void {
  for (const [playerId, held] of input.prevHeld) {
    if (input.nextHeld.has(playerId)) continue
    const phase = input.presentation.get(playerId)
    const anchor = input.resting.find((p) => p.id === held.anchorId)
    const presentationKind =
      phase?.kind ?? ('tracking' as RemotePresentationPhase['kind'])
    event('presentation', 'game_presentation_release_tick', {
      [SESSION_ID_ATTR]: input.sessionId,
      remotePlayerId: playerId,
      syncProfile: input.syncProfile,
      tickId: input.tickId,
      boardRev: input.boardRev,
      pieceid: held.anchorId,
      presentationPhase: presentationKind,
      restX: anchor ? Math.round(anchor.x * 10) / 10 : undefined,
      restY: anchor ? Math.round(anchor.y * 10) / 10 : undefined,
      offsetX: Math.round(held.offsetX * 10) / 10,
      offsetY: Math.round(held.offsetY * 10) / 10,
      memberCount: held.members.length,
    })
    if (phase?.kind === 'settling') {
      event('presentation', 'game_presentation_phase', {
        [SESSION_ID_ATTR]: input.sessionId,
        remotePlayerId: playerId,
        syncProfile: input.syncProfile,
        tickId: input.tickId,
        phase: 'settling_start',
        pieceid: phase.anchorId,
        gapPx: undefined,
        restX: anchor ? Math.round(anchor.x * 10) / 10 : undefined,
        restY: anchor ? Math.round(anchor.y * 10) / 10 : undefined,
        offsetX: Math.round(phase.offsetX * 10) / 10,
        offsetY: Math.round(phase.offsetY * 10) / 10,
      })
    }
  }
}

export type PaintedPieceOtelSample = {
  x: number
  y: number
  presentationPhase: string
}

/** Frame-to-frame painted discontinuity (release / settle handoff). */
export function emitPiecePoseJumpIfNeeded(input: {
  sessionId: string
  syncProfile: WorldSyncProfileName
  key: string
  pose: {
    playerId: string
    anchorId: string
    x: number
    y: number
    restX: number
    restY: number
    gapPx: number
    presentationPhase: string
  }
  prev: PaintedPieceOtelSample | undefined
  minJumpPx: number
}): void {
  if (!input.prev) return
  const jumpPx = Math.hypot(
    input.pose.x - input.prev.x,
    input.pose.y - input.prev.y,
  )
  if (jumpPx < input.minJumpPx) return
  event('presentation', 'game_presentation_piece_pose_jump', {
    [SESSION_ID_ATTR]: input.sessionId,
    remotePlayerId: input.pose.playerId,
    syncProfile: input.syncProfile,
    pieceid: input.pose.anchorId,
    jumpPx: Math.round(jumpPx * 10) / 10,
    prevX: Math.round(input.prev.x * 10) / 10,
    prevY: Math.round(input.prev.y * 10) / 10,
    x: Math.round(input.pose.x * 10) / 10,
    y: Math.round(input.pose.y * 10) / 10,
    restX: Math.round(input.pose.restX * 10) / 10,
    restY: Math.round(input.pose.restY * 10) / 10,
    gapPx: Math.round(input.pose.gapPx * 10) / 10,
    presentationPhase: input.pose.presentationPhase,
    prevPresentationPhase: input.prev.presentationPhase,
  })
}
