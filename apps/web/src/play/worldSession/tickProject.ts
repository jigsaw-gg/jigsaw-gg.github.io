import type { Tick } from '../../network/gen/game_pb.ts'
import type { TickWireMeta } from '../../network/syncSession.ts'
import {
  event,
  getServerSessionElapsedMs,
  SESSION_ELAPSED_MS_ATTR,
  SESSION_ID_ATTR,
} from '../../otel/index.ts'
import { isDevModeEnabled } from '../../core/devMode.ts'
import { playWindowInactive } from '../../core/tabVisibility.ts'
import { recordServerTickApplied } from '../../dev/tickIngressStats.ts'
import { sampleToPacket } from '../motionCodec.ts'
import { pieceWireRevIsStale } from '../applyTick.ts'
import { recordWireTraceSamples } from '../../world/wireTraceBuffer.ts'
import { emitRemoteReleaseTickEdges } from '../../world/presentationOtel.ts'
import { RELAY_LAG_AT_TICK_MS, WIRE_JUMP_OTEL_MIN_MS } from './constants.ts'
import { tickPlayers } from './playerPackets.ts'
import type { WorldRun } from './runtime.ts'
import type { AcceptedTick } from './tickAccept.ts'

export function projectWorldTick(
  run: WorldRun,
  tick: Tick,
  wire: TickWireMeta | undefined,
  accepted: AcceptedTick,
): void {
  const heldBeforeTick = run.remoteHeldRef.current
  const { nextCursors, nextHeld, rejectedWireCursors, rejectedWireIngress } =
    run.remoteSync.applyTickMaps({
      localPlayerId: run.playerRef.current.id,
      cols: accepted.geo.cols,
      rows: accepted.geo.rows,
      resting: accepted.placements,
      players: run.motionOnDatagram ? [] : tickPlayers(tick.players),
      feedCursors: !run.motionOnDatagram,
      holdings: tick.holdings.map((h) => ({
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
      nowMs: accepted.tickNow,
      sessionId: run.sessionId,
    })
  emitRemoteReleaseTickEdges({
    sessionId: run.sessionId,
    syncProfile: run.remoteSync.profile,
    tickId: Number(accepted.tid),
    boardRev: Number(accepted.boardRev),
    prevHeld: heldBeforeTick,
    nextHeld,
    presentation: run.remotePresentationRef.current,
    resting: accepted.placements,
  })
  if (isDevModeEnabled()) {
    const heldByPlayer = new Map<string, { x: number; y: number }>()
    for (const pose of tick.players) {
      if (pose.playerId === run.playerRef.current.id) continue
      if (!pose.held || pose.held.hide) continue
      const pkt = sampleToPacket(pose.held)
      heldByPlayer.set(pose.playerId, { x: pkt.x, y: pkt.y })
    }
    recordWireTraceSamples({
      buffer: run.wireTraceBuffer,
      localPlayerId: run.playerRef.current.id,
      cols: accepted.geo.cols,
      wireCursors: nextCursors,
      heldByPlayer,
      pieceDeltas: tick.pieceDeltas.map((p) => ({
        pieceIndex: p.pieceIndex,
        xQ: p.xQ,
        yQ: p.yQ,
        rev: p.rev,
      })),
      pieceRevIsStale: (pieceIndex, rev) =>
        pieceWireRevIsStale(run.pieceRevByIndex, pieceIndex, rev),
      nowMs: accepted.tickNow,
    })
    run.setWireTracks(run.wireTraceBuffer.snapshot())
  }

  for (const ingress of rejectedWireIngress) {
    const last =
      run.lastWireCursorJumpRejectAt.get(`ingress:${ingress.playerId}`) ?? 0
    if (accepted.tickNow - last < WIRE_JUMP_OTEL_MIN_MS) continue
    run.lastWireCursorJumpRejectAt.set(
      `ingress:${ingress.playerId}`,
      accepted.tickNow,
    )
    event('networking', 'game_wire_cursor_tick_rejected', {
      [SESSION_ID_ATTR]: run.sessionId,
      tickId: Number(accepted.tid),
      remotePlayerId: ingress.playerId,
      jumpPx: Math.round(ingress.jumpPx * 10) / 10,
      prevX: Math.round(ingress.prevX * 10) / 10,
      prevY: Math.round(ingress.prevY * 10) / 10,
      wireX: Math.round(ingress.wireX * 10) / 10,
      wireY: Math.round(ingress.wireY * 10) / 10,
    })
  }

  for (const reject of rejectedWireCursors) {
    const last = run.lastWireCursorJumpRejectAt.get(reject.playerId) ?? 0
    if (accepted.tickNow - last < WIRE_JUMP_OTEL_MIN_MS) continue
    run.lastWireCursorJumpRejectAt.set(reject.playerId, accepted.tickNow)
    const attrs = {
      [SESSION_ID_ATTR]: run.sessionId,
      tickId: Number(accepted.tid),
      remotePlayerId: reject.playerId,
      presentationPhase: reject.phase,
      jumpPx: Math.round(reject.jumpPx * 10) / 10,
      paintedX: Math.round(reject.paintedX * 10) / 10,
      paintedY: Math.round(reject.paintedY * 10) / 10,
      wireX: Math.round(reject.wireX * 10) / 10,
      wireY: Math.round(reject.wireY * 10) / 10,
    }
    event(
      'presentation',
      reject.resync
        ? 'game_wire_cursor_tracking_resync'
        : 'game_wire_cursor_jump_rejected',
      attrs,
    )
  }
  run.remoteCursorRef.current = nextCursors
  run.remoteHeldRef.current = nextHeld
  for (const [id, wire] of nextCursors) {
    if (!wire.hide) run.authoritativeWireRef.current.set(id, wire)
  }
  if (run.remoteSync.usesRepairedPresentation) {
    run.remoteMotionStaleRef.current.clear()
    for (const pose of tick.players) {
      if (pose.playerId === run.playerRef.current.id) continue
      if (pose.cursorMotionStale) {
        run.remoteMotionStaleRef.current.set(pose.playerId, true)
      }
    }
  }

  if (run.remoteSync.profile === 'relay' && wire) {
    const envelopeSessionElapsedMs = Number(wire.sessionElapsedMs)
    const serverTimeMs = Number(wire.serverTimeMs)
    const interArrivalMs =
      run.lastRelayTickReceivedAtMs > 0
        ? Math.round(accepted.tickNow - run.lastRelayTickReceivedAtMs)
        : undefined
    run.lastRelayTickReceivedAtMs = accepted.tickNow
    event('networking', 'game_relay_tick_ingress', {
      [SESSION_ID_ATTR]: run.sessionId,
      tickId: Number(accepted.tid),
      boardRev: Number(accepted.boardRev),
      interArrivalMs,
      [SESSION_ELAPSED_MS_ATTR]: envelopeSessionElapsedMs,
      serverTimeMs,
      playerPoseCount: tick.players.length,
    })

    for (const pose of tick.players) {
      if (pose.playerId === run.playerRef.current.id) continue
      if (!pose.cursor || pose.cursor.hide) continue
      const pkt = sampleToPacket(pose.cursor)
      run.relayWireMetaByPlayer.set(pose.playerId, {
        tickId: accepted.tid,
        receivedAtMs: wire.receivedAtMs,
        envelopeSessionElapsedMs,
        serverTimeMs,
        cursorClientTimeMs: pose.cursor.clientTimeMs || undefined,
        wireX: pkt.x,
        wireY: pkt.y,
        cursorMotionStale: pose.cursorMotionStale,
        heldMotionStale: pose.heldMotionStale,
      })
      event('networking', 'game_relay_wire_cursor', {
        [SESSION_ID_ATTR]: run.sessionId,
        tickId: Number(accepted.tid),
        remotePlayerId: pose.playerId,
        [SESSION_ELAPSED_MS_ATTR]: envelopeSessionElapsedMs,
        serverTimeMs,
        cursorClientTimeMs: pose.cursor.clientTimeMs || undefined,
        wireX: Math.round(pkt.x * 10) / 10,
        wireY: Math.round(pkt.y * 10) / 10,
        cursorMotionStale: pose.cursorMotionStale,
        heldMotionStale: pose.heldMotionStale,
      })

      const prevWireMeta = run.relayWireMetaByPlayer.get(pose.playerId)
      const wireCursorStaleMs = prevWireMeta
        ? Math.round(accepted.tickNow - prevWireMeta.receivedAtMs)
        : undefined

      if (playWindowInactive()) {
        const lagKey = `cursor_at_tick:${pose.playerId}`
        const lastLag = run.lastRelayLagAtTick.get(lagKey) ?? 0
        if (accepted.tickNow - lastLag >= RELAY_LAG_AT_TICK_MS) {
          run.lastRelayLagAtTick.set(lagKey, accepted.tickNow)
          const smooth = run.remoteCursorSmoothRef.current.get(pose.playerId)
          const painted = smooth?.paintedPose()
          const wirePaintGapPx = painted
            ? Math.round(
                Math.hypot(pkt.x - painted.x, pkt.y - painted.y) * 10,
              ) / 10
            : undefined
          const sessionNow = getServerSessionElapsedMs(accepted.tickNow)
          const msSinceWireApply = wireCursorStaleMs
          const sessionElapsedSinceWireMs =
            sessionNow !== null
              ? Math.round(sessionNow - envelopeSessionElapsedMs)
              : undefined
          event('presentation', 'game_relay_observer_lag', {
            kind: 'cursor_at_tick',
            [SESSION_ID_ATTR]: run.sessionId,
            remotePlayerId: pose.playerId,
            tickId: Number(accepted.tid),
            msSinceWireApply,
            sessionElapsedSinceWireMs,
            wireClientTimeMs: pose.cursor.clientTimeMs || undefined,
            wireApplySessionElapsedMs: envelopeSessionElapsedMs,
            paintSessionElapsedMs: sessionNow ?? undefined,
            wireX: Math.round(pkt.x * 10) / 10,
            wireY: Math.round(pkt.y * 10) / 10,
            paintedX: painted ? Math.round(painted.x * 10) / 10 : undefined,
            paintedY: painted ? Math.round(painted.y * 10) / 10 : undefined,
            wirePaintGapPx,
            wireCursorStaleMs,
            cursorMotionStale: pose.cursorMotionStale,
            heldMotionStale: pose.heldMotionStale,
          })
        }
      }
    }
  }
  recordServerTickApplied(accepted.tickNow)
}
