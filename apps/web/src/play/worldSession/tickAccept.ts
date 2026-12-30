import type { Tick } from '../../network/gen/game_pb.ts'
import { event, SESSION_ID_ATTR } from '../../otel/index.ts'
import { tabIsHidden } from '../../core/tabVisibility.ts'
import { recordServerTickDropped } from '../../dev/tickIngressStats.ts'
import { sampleToPacket } from '../motionCodec.ts'
import { idFromIndex } from '../../world/groups/index.ts'
import type { BuiltGeometry } from '../../world/models.ts'
import type { Placement } from '../../world/placement/index.ts'
import { applyTickBoard } from '../applyTick.ts'
import { noteEdgeLock } from './edgeLock.ts'
import { noteDiagBoardMove } from '../releasePoseDiag.ts'
import {
  clearReleaseFloorIfCaughtUp,
  reconcileRelayPendingCommits,
  relayWireBoardRevStale,
} from '../relayBoardGuard.ts'
import { WIRE_DRIFT_OTEL_MIN_MS } from './constants.ts'
import { noteBoardGap } from './boardGap.ts'
import { publishHolds } from './sessionEvents.ts'
import { noteLiveWorld } from './linkStall.ts'
import type { WorldRun } from './runtime.ts'

export type AcceptedTick = {
  tickNow: number
  tid: bigint
  boardRev: bigint
  geo: BuiltGeometry
  placements: Placement[]
}

export function acceptWorldTick(
  run: WorldRun,
  tick: Tick,
): AcceptedTick | null {
  const tickNow = performance.now()
  const tid = tick.tickId
  if (run.lastAppliedWorldTickId >= 0n && tid <= run.lastAppliedWorldTickId) {
    if (tid < run.lastAppliedWorldTickId) {
      event('networking', 'game_tick_stale', {
        [SESSION_ID_ATTR]: run.sessionId,
        tickId: Number(tid),
        lastTickId: Number(run.lastAppliedWorldTickId),
        boardRev: Number(tick.boardRev),
        pieceDeltaCount: tick.pieceDeltas.length,
        holdingCount: tick.holdings.length,
      })
    }
    recordServerTickDropped(tickNow)
    return null
  }
  run.lastAppliedWorldTickId = tid
  run.lastWorldFreshAtMs = tickNow
  noteLiveWorld(run, tickNow)
  noteUntangleAnim(run, tick.untangleAnimRemainingMs)
  noteEdgeLock(run, tick.edgeFixed, tick.edgeGroupId)

  const boardRev = tick.boardRev
  // Relay drops the whole tick until the release rev arrives. Repaired keeps
  // only the released pieces and still applies cursors and other pieces.
  if (
    run.remoteSync.profile === 'relay' &&
    relayWireBoardRevStale(run.relayBoardGuard, boardRev)
  ) {
    event('networking', 'game_tick_stale', {
      [SESSION_ID_ATTR]: run.sessionId,
      tickId: Number(tid),
      boardRev: Number(boardRev),
      lastTickId: Number(run.lastAppliedWorldTickId),
      lastBoardRev: Number(run.lastAppliedBoardRev),
      reason: 'relay_pending_board_rev',
      pendingMinBoardRev: Number(run.relayBoardGuard.minWireBoardRev),
    })
    recordServerTickDropped(tickNow)
    return null
  }
  if (
    run.lastAppliedBoardRev >= 0n &&
    boardRev < run.lastAppliedBoardRev &&
    !tick.resync
  ) {
    event('networking', 'game_tick_board_regressed', {
      [SESSION_ID_ATTR]: run.sessionId,
      tickId: Number(tid),
      boardRev: Number(boardRev),
      lastBoardRev: Number(run.lastAppliedBoardRev),
      pieceDeltaCount: tick.pieceDeltas.length,
      holdingCount: tick.holdings.length,
    })
    recordServerTickDropped(tickNow)
    return null
  }

  const geo = run.builtRef.current
  const current = run.restingRef.current
  if (!geo || !current) {
    event('networking', 'game_tick_drop_not_ready', {
      [SESSION_ID_ATTR]: run.sessionId,
      tickId: Number(tid),
      boardRev: Number(boardRev),
      hasGeo: Boolean(geo),
      hasBoard: Boolean(current),
      tabHidden: tabIsHidden(),
    })
    recordServerTickDropped(tickNow)
    return null
  }
  run.holdingsRef.current = [...tick.holdings]
  publishHolds(run)
  if (tick.won) run.setWon(true)

  for (const pose of tick.players) {
    if (pose.playerId === run.playerRef.current.id) continue
    if (
      run.remotePresentationRef.current.get(pose.playerId)?.kind !== 'holding'
    ) {
      continue
    }
    const frozen = run.remoteHeldRef.current.get(pose.playerId)
    if (
      !pose.cursor ||
      !pose.held ||
      pose.held.hide ||
      pose.cursor.hide ||
      !frozen
    ) {
      continue
    }
    const cursor = sampleToPacket(pose.cursor)
    const heldPkt = sampleToPacket(pose.held)
    const wireOffsetX = heldPkt.x - cursor.x
    const wireOffsetY = heldPkt.y - cursor.y
    const driftPx = Math.hypot(
      wireOffsetX - frozen.offsetX,
      wireOffsetY - frozen.offsetY,
    )
    if (driftPx < 12) continue
    const last = run.lastWireHoldDriftAt.get(pose.playerId) ?? 0
    if (tickNow - last < WIRE_DRIFT_OTEL_MIN_MS) continue
    run.lastWireHoldDriftAt.set(pose.playerId, tickNow)
    event('presentation', 'game_wire_hold_offset_drift', {
      [SESSION_ID_ATTR]: run.sessionId,
      remotePlayerId: pose.playerId,
      tickId: Number(tick.tickId),
      driftPx: Math.round(driftPx * 10) / 10,
      frozenOffsetX: Math.round(frozen.offsetX * 10) / 10,
      frozenOffsetY: Math.round(frozen.offsetY * 10) / 10,
      wireOffsetX: Math.round(wireOffsetX * 10) / 10,
      wireOffsetY: Math.round(wireOffsetY * 10) / 10,
      wireCursorX: Math.round(cursor.x * 10) / 10,
      wireCursorY: Math.round(cursor.y * 10) / 10,
      wireHeldX: Math.round(heldPkt.x * 10) / 10,
      wireHeldY: Math.round(heldPkt.y * 10) / 10,
    })
  }

  const pendingRelease = run.relayBoardGuard.pendingLocalCommit.size
  const boardResult = applyTickBoard(
    current,
    tick,
    geo.cols,
    geo.template,
    run.skipHeldIds(),
    run.pieceRevByIndex,
    run.relayBoardApply(),
  )
  if (boardResult.skippedStaleRev > 0) {
    event('networking', 'game_tick_piece_rev_stale', {
      [SESSION_ID_ATTR]: run.sessionId,
      tickId: Number(tid),
      boardRev: Number(boardRev),
      skippedPieces: boardResult.skippedStaleRev,
      pieceDeltaCount: tick.pieceDeltas.length,
    })
  }
  if (boardResult.skippedRelayLocal > 0) {
    event('networking', 'game_tick_relay_local_kept', {
      [SESSION_ID_ATTR]: run.sessionId,
      tickId: Number(tid),
      boardRev: Number(boardRev),
      keptPieces: boardResult.skippedRelayLocal,
    })
  }
  const heldIds = new Set<string>()
  for (const holding of tick.holdings) {
    for (const idx of holding.memberPieceIndices) {
      heldIds.add(idFromIndex(idx, geo.cols))
    }
  }
  noteDiagBoardMove({
    before: current,
    after: boardResult.placements,
    source: 'tick',
    tickId: Number(tid),
    boardRev: Number(boardRev),
    holdingCount: tick.holdings.length,
    heldIds,
  })
  if (tick.untangleAnimRemainingMs > 0 && current) {
    run.untanglePaintFrom = current.map((piece) => ({ ...piece }))
    run.untanglePaintAtMs = tickNow
  }
  run.applyBoard(boardResult.placements)
  if (boardRev > run.lastAppliedBoardRev) {
    run.lastAppliedBoardRev = boardRev
  }
  noteBoardGap(run, 'tick')
  if (pendingRelease > 0) {
    event('piece-logic', 'game_release_tick', {
      [SESSION_ID_ATTR]: run.sessionId,
      tickId: Number(tid),
      boardRev: Number(boardRev),
      pendingPieces: pendingRelease,
      skippedRelayLocal: boardResult.skippedRelayLocal,
      skippedStaleRev: boardResult.skippedStaleRev,
      pieceDeltaCount: tick.pieceDeltas.length,
    })
    noteBoardGap(run, 'release')
  }
  if (run.remoteSync.profile === 'relay' && tick.pieceDeltas.length > 0) {
    reconcileRelayPendingCommits(
      tick.pieceDeltas,
      run.playerRef.current.id,
      run.relayBoardGuard,
      run.pieceRevByIndex,
    )
    if (boardRev >= run.relayBoardGuard.minWireBoardRev) {
      run.relayBoardGuard.minWireBoardRev = 0n
    }
  } else if (run.remoteSync.profile !== 'relay') {
    clearReleaseFloorIfCaughtUp(run.relayBoardGuard, boardRev)
  }

  return {
    tickNow,
    tid,
    boardRev,
    geo,
    placements: boardResult.placements,
  }
}

function noteUntangleAnim(run: WorldRun, remainingMs: number): void {
  const animating = remainingMs > 0
  if (run.untangleAnimating === animating) return
  run.untangleAnimating = animating
  if (!animating) {
    run.untanglePaintFrom = null
    run.untanglePaintAtMs = 0
  }
  run.setUntangleAnimating(animating)
}
