import {
  event,
  getServerSessionElapsedMs,
  SESSION_ID_ATTR,
} from '../../otel/index.ts'
import { emitPiecePoseJumpIfNeeded } from '../../world/presentationOtel.ts'
import {
  CURSOR_OTEL_MIN_MS,
  CURSOR_STUCK_GAP_PX,
  CURSOR_STUCK_MIN_MS,
  GLUE_BREAK_MIN_PX,
  GLUE_BREAK_OTEL_MIN_MS,
  PIECE_POSE_JUMP_MIN_PX,
  PIECE_SETTLE_OTEL_MIN_MS,
} from './constants.ts'
import { paintParkingAndFrame } from './paintFrame.ts'
import type { WorldRun } from './runtime.ts'

type PaintFrame = ReturnType<typeof paintParkingAndFrame>

export function observeRemotePaint(
  run: WorldRun,
  frame: PaintFrame,
  now: number,
): void {
  for (const pose of frame.remoteCursorPoses) {
    const wire = run.remoteCursorRef.current.get(pose.id)
    if (wire && !wire.hide) {
      const gapPx = Math.hypot(wire.x - pose.x, wire.y - pose.y)
      const sample = run.cursorStuckSample.get(pose.id)
      const paintedStill =
        sample && Math.hypot(sample.x - pose.x, sample.y - pose.y) < 1.5
      if (gapPx >= CURSOR_STUCK_GAP_PX && paintedStill && sample) {
        const stuckMs = now - sample.sinceMs
        const lastStuck = run.lastCursorStuckOtelAt.get(pose.id) ?? 0
        if (
          stuckMs >= CURSOR_STUCK_MIN_MS &&
          now - lastStuck >= CURSOR_STUCK_MIN_MS
        ) {
          run.lastCursorStuckOtelAt.set(pose.id, now)
          event('presentation', 'game_presentation_cursor_stuck', {
            [SESSION_ID_ATTR]: run.sessionId,
            remotePlayerId: pose.id,
            gapPx: Math.round(gapPx * 10) / 10,
            stuckMs: Math.round(stuckMs),
            paintedX: Math.round(pose.x * 10) / 10,
            paintedY: Math.round(pose.y * 10) / 10,
            wireX: Math.round(wire.x * 10) / 10,
            wireY: Math.round(wire.y * 10) / 10,
          })
        }
      }
      if (!sample || Math.hypot(sample.x - pose.x, sample.y - pose.y) >= 1.5) {
        run.cursorStuckSample.set(pose.id, {
          x: pose.x,
          y: pose.y,
          sinceMs: now,
        })
      }
    }

    const lastOtel = run.lastRemoteCursorOtelAt.get(pose.id) ?? 0
    if (now - lastOtel >= CURSOR_OTEL_MIN_MS) {
      run.lastRemoteCursorOtelAt.set(pose.id, now)
      event('presentation', 'cursor_remote', {
        [SESSION_ID_ATTR]: run.sessionId,
        remotePlayerId: pose.id,
        x: Math.round(pose.x * 10) / 10,
        y: Math.round(pose.y * 10) / 10,
        targetX: Math.round(pose.targetX * 10) / 10,
        targetY: Math.round(pose.targetY * 10) / 10,
        wireX: wire ? Math.round(wire.x * 10) / 10 : undefined,
        wireY: wire ? Math.round(wire.y * 10) / 10 : undefined,
      })
    }

    if (run.remoteSync.profile === 'relay') {
      const lagKey = `cursor:${pose.id}`
      const lastLag = run.lastRelayObserverLagOtelAt.get(lagKey) ?? 0
      if (now - lastLag >= CURSOR_OTEL_MIN_MS) {
        run.lastRelayObserverLagOtelAt.set(lagKey, now)
        const meta = run.relayWireMetaByPlayer.get(pose.id)
        const sessionNow = getServerSessionElapsedMs(now)
        const wirePaintGapPx = wire
          ? Math.round(Math.hypot(wire.x - pose.x, wire.y - pose.y) * 10) / 10
          : undefined
        const msSinceWireApply = meta
          ? Math.round(now - meta.receivedAtMs)
          : undefined
        const sessionElapsedSinceWireMs =
          meta && sessionNow !== null
            ? Math.round(sessionNow - meta.envelopeSessionElapsedMs)
            : undefined
        event('presentation', 'game_relay_observer_lag', {
          kind: 'cursor',
          [SESSION_ID_ATTR]: run.sessionId,
          remotePlayerId: pose.id,
          tickId: meta ? Number(meta.tickId) : undefined,
          msSinceWireApply,
          sessionElapsedSinceWireMs,
          wireClientTimeMs: meta?.cursorClientTimeMs,
          wireApplySessionElapsedMs: meta?.envelopeSessionElapsedMs,
          paintSessionElapsedMs: sessionNow ?? undefined,
          wireX: wire ? Math.round(wire.x * 10) / 10 : undefined,
          wireY: wire ? Math.round(wire.y * 10) / 10 : undefined,
          paintedX: Math.round(pose.x * 10) / 10,
          paintedY: Math.round(pose.y * 10) / 10,
          wirePaintGapPx,
          cursorMotionStale: meta?.cursorMotionStale,
          heldMotionStale: meta?.heldMotionStale,
        })
      }
    }
  }

  for (const pose of frame.remotePiecePoses) {
    const key = `${pose.playerId}:${pose.anchorId}`
    const prevSample = run.lastPaintedPieceSample.get(key)
    emitPiecePoseJumpIfNeeded({
      sessionId: run.sessionId,
      syncProfile: run.remoteSync.profile,
      key,
      pose,
      prev: prevSample,
      minJumpPx: PIECE_POSE_JUMP_MIN_PX,
    })
    const pieceOtelMinMs =
      pose.presentationPhase === 'settling'
        ? PIECE_SETTLE_OTEL_MIN_MS
        : CURSOR_OTEL_MIN_MS
    const lastOtel = run.lastRemotePieceOtelAt.get(key) ?? 0
    if (now - lastOtel >= pieceOtelMinMs) {
      run.lastRemotePieceOtelAt.set(key, now)
      run.lastPaintedPieceSample.set(key, {
        x: pose.x,
        y: pose.y,
        presentationPhase: pose.presentationPhase,
      })
      event('presentation', 'piece_remote', {
        [SESSION_ID_ATTR]: run.sessionId,
        remotePlayerId: pose.playerId,
        syncProfile: run.remoteSync.profile,
        pieceid: pose.anchorId,
        presentationPhase: pose.presentationPhase,
        x: Math.round(pose.x * 10) / 10,
        y: Math.round(pose.y * 10) / 10,
        restX: Math.round(pose.restX * 10) / 10,
        restY: Math.round(pose.restY * 10) / 10,
        gapPx: Math.round(pose.gapPx * 10) / 10,
        glueGapPx: Math.round(pose.glueGapPx * 10) / 10,
        cursorX: Math.round(pose.cursorX * 10) / 10,
        cursorY: Math.round(pose.cursorY * 10) / 10,
        offsetX: Math.round(pose.offsetX * 10) / 10,
        offsetY: Math.round(pose.offsetY * 10) / 10,
      })
      if (run.remoteSync.profile === 'relay') {
        const lagKey = `held:${pose.playerId}:${pose.anchorId}`
        const lastLag = run.lastRelayObserverLagOtelAt.get(lagKey) ?? 0
        if (now - lastLag >= CURSOR_OTEL_MIN_MS) {
          run.lastRelayObserverLagOtelAt.set(lagKey, now)
          const meta = run.relayWireMetaByPlayer.get(pose.playerId)
          const sessionNow = getServerSessionElapsedMs(now)
          const msSinceWireApply = meta
            ? Math.round(now - meta.receivedAtMs)
            : undefined
          const sessionElapsedSinceWireMs =
            meta && sessionNow !== null
              ? Math.round(sessionNow - meta.envelopeSessionElapsedMs)
              : undefined
          event('presentation', 'game_relay_observer_lag', {
            kind: 'held_piece',
            [SESSION_ID_ATTR]: run.sessionId,
            remotePlayerId: pose.playerId,
            pieceid: pose.anchorId,
            presentationPhase: pose.presentationPhase,
            tickId: meta ? Number(meta.tickId) : undefined,
            msSinceWireApply,
            sessionElapsedSinceWireMs,
            wireClientTimeMs: meta?.cursorClientTimeMs,
            wireApplySessionElapsedMs: meta?.envelopeSessionElapsedMs,
            paintSessionElapsedMs: sessionNow ?? undefined,
            paintedX: Math.round(pose.x * 10) / 10,
            paintedY: Math.round(pose.y * 10) / 10,
            restGapPx: Math.round(pose.gapPx * 10) / 10,
            glueGapPx: Math.round(pose.glueGapPx * 10) / 10,
            cursorMotionStale: meta?.cursorMotionStale,
            heldMotionStale: meta?.heldMotionStale,
          })
        }
      }
      if (
        pose.presentationPhase === 'holding' &&
        pose.glueGapPx >= GLUE_BREAK_MIN_PX
      ) {
        const glueKey = pose.playerId
        const lastGlue = run.lastGlueBreakOtelAt.get(glueKey) ?? 0
        if (now - lastGlue >= GLUE_BREAK_OTEL_MIN_MS) {
          run.lastGlueBreakOtelAt.set(glueKey, now)
          event('presentation', 'game_presentation_glue_break', {
            [SESSION_ID_ATTR]: run.sessionId,
            remotePlayerId: pose.playerId,
            pieceid: pose.anchorId,
            glueGapPx: Math.round(pose.glueGapPx * 10) / 10,
            gapPx: Math.round(pose.gapPx * 10) / 10,
          })
        }
      }
    }
  }
}
