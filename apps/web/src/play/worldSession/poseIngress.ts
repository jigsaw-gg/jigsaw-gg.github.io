import type { PlayerPose } from '../../network/gen/game_pb.ts'
import { playWindowInactive } from '../../core/tabVisibility.ts'
import {
  event,
  getServerSessionElapsedMs,
  SESSION_ELAPSED_MS_ATTR,
  SESSION_ID_ATTR,
} from '../../otel/index.ts'
import { sampleToPacket } from '../motionCodec.ts'
import { RELAY_LAG_AT_TICK_MS } from './constants.ts'
import type { WorldRun } from './runtime.ts'

/** 0 means this pose has no mover clock (park, hide, or a scripted snap). */
function clockMs(value: number | undefined): number | undefined {
  if (value == null || !Number.isFinite(value)) return undefined
  return value
}

/**
 * Reliable world-tick arrival. WebTransport ticks often carry no players;
 * those poses are recorded from the datagram in `noteAppliedPlayerPoses`.
 */
export function noteReliableTickIngress(
  run: WorldRun,
  input: {
    tickId: bigint
    boardRev: bigint
    nowMs: number
    playerPoseCount: number
    envelopeSessionElapsedMs: number
    serverTimeMs: number
  },
): void {
  const interArrivalMs =
    run.lastRelayTickReceivedAtMs > 0
      ? Math.round(input.nowMs - run.lastRelayTickReceivedAtMs)
      : undefined
  run.lastRelayTickReceivedAtMs = input.nowMs
  event('networking', 'game_relay_tick_ingress', {
    [SESSION_ID_ATTR]: run.sessionId,
    syncProfile: run.remoteSync.profile,
    tickId: Number(input.tickId),
    boardRev: Number(input.boardRev),
    interArrivalMs,
    [SESSION_ELAPSED_MS_ATTR]: input.envelopeSessionElapsedMs,
    serverTimeMs: input.serverTimeMs,
    playerPoseCount: input.playerPoseCount,
  })
}

/**
 * One applied remote pose (tick player list, or a PoseFanout datagram).
 * Does not change cursors or holds; callers apply motion first.
 */
export function noteAppliedPlayerPoses(
  run: WorldRun,
  input: {
    players: readonly PlayerPose[]
    tickId: bigint
    nowMs: number
    receivedAtMs: number
    envelopeSessionElapsedMs: number | undefined
    serverTimeMs: number | undefined
  },
): void {
  for (const pose of input.players) {
    if (pose.playerId === run.playerRef.current.id) continue
    const cursor = pose.cursor
    const cursorVisible = Boolean(cursor && !cursor.hide)
    const held = pose.held
    const heldVisible = Boolean(held && !held.hide)
    if (!cursorVisible && !heldVisible) continue

    const prev = run.relayWireMetaByPlayer.get(pose.playerId)
    const interArrivalMs = prev
      ? Math.round(input.nowMs - prev.receivedAtMs)
      : undefined
    const cursorPkt = cursorVisible && cursor ? sampleToPacket(cursor) : null
    const cursorClientTimeMs = cursorVisible
      ? clockMs(cursor?.clientTimeMs)
      : undefined
    const heldClientTimeMs = heldVisible
      ? clockMs(held?.clientTimeMs)
      : undefined
    const wireX = cursorPkt?.x
    const wireY = cursorPkt?.y

    run.relayWireMetaByPlayer.set(pose.playerId, {
      tickId: input.tickId,
      receivedAtMs: input.receivedAtMs,
      envelopeSessionElapsedMs:
        input.envelopeSessionElapsedMs ?? prev?.envelopeSessionElapsedMs ?? 0,
      serverTimeMs: input.serverTimeMs ?? prev?.serverTimeMs ?? 0,
      cursorClientTimeMs,
      heldClientTimeMs,
      wireX: wireX ?? prev?.wireX ?? 0,
      wireY: wireY ?? prev?.wireY ?? 0,
      cursorMotionStale: pose.cursorMotionStale,
      heldMotionStale: pose.heldMotionStale,
    })

    if (!cursorVisible || wireX == null || wireY == null) continue

    event('networking', 'game_relay_wire_cursor', {
      [SESSION_ID_ATTR]: run.sessionId,
      syncProfile: run.remoteSync.profile,
      tickId: Number(input.tickId),
      remotePlayerId: pose.playerId,
      ...(input.envelopeSessionElapsedMs != null
        ? { [SESSION_ELAPSED_MS_ATTR]: input.envelopeSessionElapsedMs }
        : {}),
      ...(input.serverTimeMs != null
        ? { serverTimeMs: input.serverTimeMs }
        : {}),
      interArrivalMs,
      cursorClientTimeMs,
      heldClientTimeMs,
      wireX: Math.round(wireX * 10) / 10,
      wireY: Math.round(wireY * 10) / 10,
      cursorMotionStale: pose.cursorMotionStale,
      heldMotionStale: pose.heldMotionStale,
    })

    if (!playWindowInactive()) continue
    const lagKey = `cursor_at_tick:${pose.playerId}`
    const lastLag = run.lastRelayLagAtTick.get(lagKey) ?? 0
    if (input.nowMs - lastLag < RELAY_LAG_AT_TICK_MS) continue
    run.lastRelayLagAtTick.set(lagKey, input.nowMs)
    const painted = run.remoteCursorSmoothRef.current
      .get(pose.playerId)
      ?.paintedPose()
    const sessionNow = getServerSessionElapsedMs(input.nowMs)
    const sessionElapsed = input.envelopeSessionElapsedMs
    event('presentation', 'game_relay_observer_lag', {
      kind: 'cursor_at_tick',
      [SESSION_ID_ATTR]: run.sessionId,
      syncProfile: run.remoteSync.profile,
      remotePlayerId: pose.playerId,
      tickId: Number(input.tickId),
      msSinceWireApply: Math.round(input.nowMs - input.receivedAtMs),
      interArrivalMs,
      sessionElapsedSinceWireMs:
        sessionNow != null && sessionElapsed != null
          ? Math.round(sessionNow - sessionElapsed)
          : undefined,
      wireClientTimeMs: cursorClientTimeMs,
      heldClientTimeMs,
      wireApplySessionElapsedMs: sessionElapsed,
      paintSessionElapsedMs: sessionNow ?? undefined,
      wireX: Math.round(wireX * 10) / 10,
      wireY: Math.round(wireY * 10) / 10,
      paintedX: painted ? Math.round(painted.x * 10) / 10 : undefined,
      paintedY: painted ? Math.round(painted.y * 10) / 10 : undefined,
      wirePaintGapPx: painted
        ? Math.round(Math.hypot(wireX - painted.x, wireY - painted.y) * 10) / 10
        : undefined,
      cursorMotionStale: pose.cursorMotionStale,
      heldMotionStale: pose.heldMotionStale,
    })
  }
}
