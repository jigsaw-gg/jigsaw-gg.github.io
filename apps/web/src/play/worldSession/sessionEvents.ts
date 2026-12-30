import {
  GameEvent_Kind,
  TransportKind,
  type ClaimResult,
  type GameEvent,
  type MergeResult,
  type PresenceUpdate,
  type ReleaseHoldVoteUpdate,
  type UntangleVoteUpdate,
  type FixEdgeVoteUpdate,
  type Welcome,
} from '../../network/gen/game_pb.ts'
import { event, SESSION_ID_ATTR } from '../../otel/index.ts'
import { isDevModeEnabled } from '../../core/devMode.ts'
import {
  activeProfileFromWelcome,
  createRemoteSyncDriver,
} from '../../world/remoteSync/driver.ts'
import { profilesMatch } from '../../world/syncProfile.ts'
import { protoBoardToJson } from '../applyTick.ts'
import { resetRelayBoardGuard } from '../relayBoardGuard.ts'
import { holdsFromProto } from '../holds.ts'
import {
  releaseHoldVoteFromProto,
  releaseHoldVoteFromWelcome,
} from '../releaseHold.ts'
import { voteFromProto, voteFromWelcome } from '../untangle.ts'
import { fixEdgeVoteFromProto, fixEdgeVoteFromWelcome } from '../fixEdge.ts'
import { noteLiveWorld } from './linkStall.ts'
import { settleMerge } from './mergeGate.ts'
import type { WorldRun } from './runtime.ts'

export function publishHolds(run: WorldRun): void {
  const cols = run.builtRef.current?.cols ?? 1
  run.setHolds(holdsFromProto(run.holdingsRef.current, cols))
}

export function onWelcome(
  run: WorldRun,
  welcome: Welcome,
  seq: bigint,
  serverTimeMs = 0,
): void {
  run.lastAppliedWorldTickId = -1n
  run.lastPoseTickId = -1n
  run.posePkt.clear()
  run.packetRepair?.reset()
  run.motionOnDatagram = welcome.transport === TransportKind.WEBTRANSPORT
  if (welcome.transport === TransportKind.WEBTRANSPORT) {
    run.setTransport('webtransport')
  } else if (welcome.transport === TransportKind.WEBSOCKET) {
    run.setTransport('websocket')
  }
  run.lastAppliedBoardRev = -1n
  run.pieceRevByIndex.clear()
  resetRelayBoardGuard(run.relayBoardGuard)
  run.wireTraceBuffer.clear()
  run.authoritativeWireRef.current.clear()
  run.remoteMotionStaleRef.current.clear()
  const welcomeNow = performance.now()
  run.lastWorldFreshAtMs = welcomeNow
  if (run.lastLiveWorldAtMs === 0) noteLiveWorld(run, welcomeNow)
  if (isDevModeEnabled()) run.setWireTracks([])
  const serverProfile = activeProfileFromWelcome(welcome)
  if (!profilesMatch(run.localSyncPreference, serverProfile)) {
    event('networking', 'game_sync_profile_mismatch', {
      [SESSION_ID_ATTR]: run.sessionId,
      localProfile: run.localSyncPreference,
      serverProfile,
    })
  }
  run.remoteSync = createRemoteSyncDriver(serverProfile)
  run.presentationDelayMsRef.current =
    run.remoteSync.presentationDelayMs(welcome)
  run.relayWireMetaByPlayer.clear()
  run.lastRelayTickReceivedAtMs = 0
  run.remoteCursorSmoothRef.current.clear()
  run.remotePresentationRef.current.clear()
  run.lastPaintedPieceSample.clear()
  run.applyPresenceRef.current(welcome.players)
  if (seq >= run.lastVoteServerSeq) {
    run.lastVoteServerSeq = seq
    run.setUntangleVote(voteFromWelcome(welcome))
  }
  if (seq >= run.lastFixEdgeVoteServerSeq) {
    run.lastFixEdgeVoteServerSeq = seq
    run.setFixEdgeVote(fixEdgeVoteFromWelcome(welcome))
  }
  run.holdingsRef.current = [...welcome.holdings]
  publishHolds(run)
  if (serverTimeMs > 0) run.setServerTimeMs(serverTimeMs)
  run.setWon(welcome.won)
  if (seq >= run.lastReleaseVoteServerSeq) {
    run.lastReleaseVoteServerSeq = seq
    run.setReleaseHoldVote(releaseHoldVoteFromWelcome(welcome))
  }
  if (welcome.board && run.builtRef.current) {
    run.absorbAuthoritativeBoard(
      protoBoardToJson(welcome.board),
      run.builtRef.current.cols,
      run.builtRef.current.template,
      'welcome',
    )
    run.welcomeBoardApplied = true
  }
}

export function onClaimResult(run: WorldRun, result: ClaimResult): void {
  const held = run.localDragRef.current
  if (!held || held.claimId !== result.clientClaimId) {
    // The hold ended before this answer came (a quick turn or drag). A
    // denied claim means the server kept none of it: put the pieces back.
    const before = run.unconfirmedHolds.get(result.clientClaimId)?.before
    run.unconfirmedHolds.delete(result.clientClaimId)
    const resting = run.restingRef.current
    if (
      before &&
      resting &&
      (!result.accepted || result.grantedPieceIndices.length === 0)
    ) {
      event('piece-logic', 'game_claim_denied_after_release', {
        [SESSION_ID_ATTR]: run.sessionId,
        clientClaimId: Number(result.clientClaimId),
      })
      const prior = new Map(before.map((piece) => [piece.id, piece]))
      run.applyBoard(resting.map((piece) => prior.get(piece.id) ?? piece))
      run.setYieldNonce((n) => n + 1)
    }
    return
  }
  if (!result.accepted || result.grantedPieceIndices.length === 0) {
    event('piece-logic', 'game_claim_denied_local', {
      [SESSION_ID_ATTR]: run.sessionId,
      clientClaimId: Number(result.clientClaimId),
      denied: result.deniedPieceIndices.length,
    })
    run.localDragRef.current = null
    run.resetDragSender()
    run.setYieldNonce((n) => n + 1)
    return
  }
  held.claimed = true
}

export function onMergeResult(run: WorldRun, result: MergeResult): void {
  const settled = settleMerge(
    run.mergeGate,
    result.accepted,
    result.rejectReason || undefined,
    (request) => {
      if (run.closed) return
      run.session.sendMerge(request)
    },
  )
  if (!result.accepted) {
    event('piece-logic', 'game_merge_denied_local', {
      [SESSION_ID_ATTR]: run.sessionId,
      clientMergeId: Number(result.clientMergeId),
      rejectReason: result.rejectReason || undefined,
    })
    if (settled === 'retry') return
    run.setYieldNonce((n) => n + 1)
    return
  }
  // Prefer the merge board snapshot so a stale tick cannot un-join locally
  // before the server's next grouped delta arrives.
  if (result.board && run.builtRef.current) {
    run.absorbAuthoritativeBoard(
      protoBoardToJson(result.board),
      run.builtRef.current.cols,
      run.builtRef.current.template,
      'merge',
    )
  }
}

export function onPresence(run: WorldRun, presence: PresenceUpdate): void {
  run.applyPresenceRef.current(presence.players)
  for (const id of presence.removedPlayerIds) {
    run.remoteCursorRef.current.delete(id)
    run.authoritativeWireRef.current.delete(id)
    run.remoteMotionStaleRef.current.delete(id)
    run.remoteCursorSmoothRef.current.delete(id)
    run.remoteHeldRef.current.delete(id)
    run.remotePresentationRef.current.delete(id)
  }
}

export function onUntangleVote(
  run: WorldRun,
  vote: UntangleVoteUpdate,
  seq: bigint,
): void {
  if (seq < run.lastVoteServerSeq) return
  run.lastVoteServerSeq = seq
  run.setUntangleVote(voteFromProto(vote))
}

export function onReleaseHoldVote(
  run: WorldRun,
  vote: ReleaseHoldVoteUpdate,
  seq: bigint,
): void {
  if (seq < run.lastReleaseVoteServerSeq) return
  run.lastReleaseVoteServerSeq = seq
  run.setReleaseHoldVote(releaseHoldVoteFromProto(vote))
}

export function onFixEdgeVote(
  run: WorldRun,
  vote: FixEdgeVoteUpdate,
  seq: bigint,
): void {
  if (seq < run.lastFixEdgeVoteServerSeq) return
  run.lastFixEdgeVoteServerSeq = seq
  run.setFixEdgeVote(fixEdgeVoteFromProto(vote))
}

export function onGameEvent(run: WorldRun, gameEvent: GameEvent): void {
  if (
    gameEvent.kind === GameEvent_Kind.FORCE_RELEASE ||
    gameEvent.kind === GameEvent_Kind.UNTANGLE ||
    gameEvent.kind === GameEvent_Kind.FIX_EDGE
  ) {
    event('piece-logic', 'game_force_release', {
      [SESSION_ID_ATTR]: run.sessionId,
    })
    run.localDragRef.current = null
    run.resetDragSender()
    run.setYieldNonce((n) => n + 1)
  }
  if (gameEvent.kind === GameEvent_Kind.GAME_WON) {
    run.setWon(true)
  }
  if (
    gameEvent.kind === GameEvent_Kind.UNTANGLE ||
    gameEvent.kind === GameEvent_Kind.FIX_EDGE
  ) {
    run.untangleAnimating = true
    run.untanglePaintFrom = run.restingRef.current
      ? run.restingRef.current.map((piece) => ({ ...piece }))
      : null
    run.untanglePaintAtMs = performance.now()
    run.setUntangleAnimating(true)
  }
  if (gameEvent.board && run.builtRef.current) {
    run.absorbAuthoritativeBoard(
      protoBoardToJson(gameEvent.board),
      run.builtRef.current.cols,
      run.builtRef.current.template,
      'event',
    )
  }
}
