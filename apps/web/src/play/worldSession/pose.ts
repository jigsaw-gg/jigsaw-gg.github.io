import { create } from '@bufbuild/protobuf'
import {
  TickSchema,
  type PoseFanout,
  type PoseSnapshot,
} from '../../network/gen/game_pb.ts'
import { event, SESSION_ID_ATTR } from '../../otel/index.ts'
import { applyTickBoard } from '../applyTick.ts'
import {
  reconcileRelayPendingCommits,
  relayWireBoardRevStale,
} from '../relayBoardGuard.ts'
import { emitRemoteReleaseTickEdges } from '../../world/presentationOtel.ts'
import { tickPlayers } from './playerPackets.ts'
import type { WorldRun } from './runtime.ts'

export function onPoseSnapshot(run: WorldRun, snap: PoseSnapshot): void {
  const snapNow = performance.now()
  const geo = run.builtRef.current
  const current = run.restingRef.current
  if (!geo || !current) return

  const tid = snap.tickId
  const boardRev = snap.boardRev
  if (run.lastAppliedWorldTickId >= 0n && tid <= run.lastAppliedWorldTickId) {
    if (tid < run.lastAppliedWorldTickId) {
      event('networking', 'game_pose_snapshot_stale', {
        [SESSION_ID_ATTR]: run.sessionId,
        tickId: Number(tid),
        boardRev: Number(boardRev),
        lastTickId: Number(run.lastAppliedWorldTickId),
        lastBoardRev: Number(run.lastAppliedBoardRev),
        reason: 'tick',
      })
    }
    return
  }
  if (run.lastAppliedBoardRev >= 0n && boardRev < run.lastAppliedBoardRev) {
    event('networking', 'game_pose_snapshot_stale', {
      [SESSION_ID_ATTR]: run.sessionId,
      tickId: Number(tid),
      boardRev: Number(boardRev),
      lastTickId: Number(run.lastAppliedWorldTickId),
      lastBoardRev: Number(run.lastAppliedBoardRev),
      reason: 'board_rev',
    })
    return
  }
  if (relayWireBoardRevStale(run.relayBoardGuard, boardRev)) {
    event('networking', 'game_pose_snapshot_stale', {
      [SESSION_ID_ATTR]: run.sessionId,
      tickId: Number(tid),
      boardRev: Number(boardRev),
      lastTickId: Number(run.lastAppliedWorldTickId),
      lastBoardRev: Number(run.lastAppliedBoardRev),
      reason: 'relay_pending_board_rev',
      pendingMinBoardRev: Number(run.relayBoardGuard.minWireBoardRev),
    })
    return
  }

  run.lastAppliedWorldTickId = tid
  run.lastWorldFreshAtMs = snapNow

  run.holdingsRef.current = [...snap.holdings]

  run.remoteMotionStaleRef.current.clear()
  for (const pose of snap.players) {
    if (pose.playerId === run.playerRef.current.id) continue
    if (pose.cursorMotionStale) {
      run.remoteMotionStaleRef.current.set(pose.playerId, true)
    }
  }

  const pseudoTick = create(TickSchema, {
    tickId: tid,
    boardRev,
    pieceDeltas: snap.pieces,
    holdings: snap.holdings,
    players: snap.players,
    resync: true,
  })
  const boardResult = applyTickBoard(
    current,
    pseudoTick,
    geo.cols,
    geo.template,
    run.skipHeldIds(),
    run.pieceRevByIndex,
    run.relayBoardApply(),
  )
  run.applyBoard(boardResult.placements)
  if (boardRev > run.lastAppliedBoardRev) {
    run.lastAppliedBoardRev = boardRev
  }
  if (run.remoteSync.profile === 'relay') {
    reconcileRelayPendingCommits(
      snap.pieces,
      run.playerRef.current.id,
      run.relayBoardGuard,
      run.pieceRevByIndex,
    )
    if (boardRev >= run.relayBoardGuard.minWireBoardRev) {
      run.relayBoardGuard.minWireBoardRev = 0n
    }
  }
  if (boardResult.skippedStaleRev > 0) {
    event('networking', 'game_pose_snapshot_piece_rev_stale', {
      [SESSION_ID_ATTR]: run.sessionId,
      tickId: Number(tid),
      boardRev: Number(boardRev),
      skippedPieces: boardResult.skippedStaleRev,
    })
  }
  if (boardResult.skippedRelayLocal > 0) {
    event('networking', 'game_pose_snapshot_relay_local_kept', {
      [SESSION_ID_ATTR]: run.sessionId,
      tickId: Number(tid),
      boardRev: Number(boardRev),
      keptPieces: boardResult.skippedRelayLocal,
    })
  }

  const heldBeforeSnap = run.remoteHeldRef.current
  const snapshotPosesLive = !(
    run.motionOnDatagram &&
    run.lastPoseTickId >= 0n &&
    tid < run.lastPoseTickId
  )
  if (snapshotPosesLive) run.lastPoseTickId = tid
  const { nextCursors, nextHeld } = run.remoteSync.applyTickMaps({
    localPlayerId: run.playerRef.current.id,
    cols: geo.cols,
    rows: geo.rows,
    resting: boardResult.placements,
    players: snapshotPosesLive ? tickPlayers(snap.players) : [],
    feedCursors: snapshotPosesLive,
    holdings: snap.holdings.map((h) => ({
      playerId: h.playerId,
      memberPieceIndices: h.memberPieceIndices,
      anchorPieceIndex: h.anchorPieceIndex,
      groupId: h.groupId,
    })),
    prevCursors: run.remoteCursorRef.current,
    prevHeld: run.remoteHeldRef.current,
    cursorSmooth: run.remoteCursorSmoothRef.current,
    presentation: run.remotePresentationRef.current,
    presentationDelayMs: run.presentationDelayMsRef.current,
    nowMs: snapNow,
  })
  emitRemoteReleaseTickEdges({
    sessionId: run.sessionId,
    syncProfile: run.remoteSync.profile,
    tickId: Number(tid),
    boardRev: Number(boardRev),
    prevHeld: heldBeforeSnap,
    nextHeld,
    presentation: run.remotePresentationRef.current,
    resting: boardResult.placements,
  })
  run.remoteCursorRef.current = nextCursors
  run.remoteHeldRef.current = nextHeld
  for (const [id, wire] of nextCursors) {
    if (!wire.hide) run.authoritativeWireRef.current.set(id, wire)
  }

  event('networking', 'game_pose_snapshot', {
    [SESSION_ID_ATTR]: run.sessionId,
    tickId: Number(snap.tickId),
    boardRev: Number(snap.boardRev),
    playerCount: snap.players.length,
    pieceCount: snap.pieces.length,
    holdingCount: snap.holdings.length,
  })
}

export function onPoseFanout(run: WorldRun, fanout: PoseFanout): void {
  if (run.lastPoseTickId >= 0n && fanout.tickId < run.lastPoseTickId) return
  const geo = run.builtRef.current
  const resting = run.restingRef.current
  if (!geo || !resting) return
  run.lastPoseTickId = fanout.tickId
  const now = performance.now()
  const { nextCursors, nextHeld } = run.remoteSync.applyTickMaps({
    localPlayerId: run.playerRef.current.id,
    cols: geo.cols,
    rows: geo.rows,
    resting,
    players: tickPlayers(fanout.players),
    holdings: run.holdingsRef.current.map((h) => ({
      playerId: h.playerId,
      memberPieceIndices: h.memberPieceIndices,
      anchorPieceIndex: h.anchorPieceIndex,
      groupId: h.groupId,
    })),
    prevCursors: run.remoteCursorRef.current,
    prevHeld: run.remoteHeldRef.current,
    cursorSmooth: run.remoteCursorSmoothRef.current,
    presentation: run.remotePresentationRef.current,
    presentationDelayMs: run.presentationDelayMsRef.current,
    nowMs: now,
  })
  run.remoteCursorRef.current = nextCursors
  run.remoteHeldRef.current = nextHeld
  for (const [id, wire] of nextCursors) {
    if (!wire.hide) run.authoritativeWireRef.current.set(id, wire)
  }
  if (run.remoteSync.usesRepairedPresentation) {
    run.remoteMotionStaleRef.current.clear()
    for (const pose of fanout.players) {
      if (pose.playerId === run.playerRef.current.id) continue
      if (pose.cursorMotionStale) {
        run.remoteMotionStaleRef.current.set(pose.playerId, true)
      }
    }
  }
}
