import { create, fromBinary } from '@bufbuild/protobuf'
import {
  ClientEnvelopeSchema,
  HeartbeatSchema,
  MotionDatagramSchema,
  StreamKind,
  type ServerEnvelope,
  type StreamFrame,
  type Tick,
} from './gen/game_pb.ts'
import {
  event,
  PLAYER_ID_ATTR,
  SESSION_ELAPSED_MS_ATTR,
  SESSION_ID_ATTR,
  setServerSessionElapsedMs,
} from '../otel/index.ts'
import { HEARTBEAT_INTERVAL_MS } from '../core/config.ts'
import { playWindowInactive } from '../core/tabVisibility.ts'
import {
  clearServerTickIngressStats,
  recordServerTickDropped,
  recordServerTickReceived,
} from '../dev/tickIngressStats.ts'
import { sendClient } from './syncSend.ts'
import {
  HIDDEN_TICK_COALESCE_MIN_MS,
  type SyncIo,
  type TickWireMeta,
} from './syncTypes.ts'

export function handleMotion(io: SyncIo, bytes: Uint8Array): void {
  let datagram
  try {
    datagram = fromBinary(MotionDatagramSchema, bytes)
  } catch {
    return
  }
  if (datagram.body.case !== 'poses') return
  io.handlers.onPoseFanout(datagram.body.value, {
    serverTimeMs: datagram.timeMs,
    receivedAtMs: performance.now(),
  })
}

export function startHeartbeat(io: SyncIo): void {
  stopHeartbeat(io)
  io.heartbeatTimer = window.setInterval(() => {
    const nonce = crypto.randomUUID().slice(0, 8)
    io.pendingHeartbeat = { nonce, sentAt: performance.now() }
    sendClient(
      io,
      StreamKind.INPUT,
      create(ClientEnvelopeSchema, {
        body: {
          case: 'heartbeat',
          value: create(HeartbeatSchema, { nonce }),
        },
      }),
    )
  }, HEARTBEAT_INTERVAL_MS)
}

export function stopHeartbeat(io: SyncIo): void {
  if (io.heartbeatTimer) {
    window.clearInterval(io.heartbeatTimer)
    io.heartbeatTimer = 0
  }
}

export function cancelCoalescedTickFlush(io: SyncIo): void {
  io.pendingTick = null
  io.coalescedSkip = 0
  io.lastHiddenCoalesceApplyMs = 0
}

export function flushHiddenCoalescedTicksIfDue(
  io: SyncIo,
  now: number = performance.now(),
): void {
  if (!io.coalesceHiddenTicks || !playWindowInactive()) return
  if (!io.pendingTick) return
  if (now - io.lastHiddenCoalesceApplyMs >= HIDDEN_TICK_COALESCE_MIN_MS) {
    flushCoalescedPendingTick(io, now)
  }
}

export function flushCoalescedPendingTick(io: SyncIo, now: number): void {
  const pending = io.pendingTick
  if (!pending) return
  io.pendingTick = null
  const skip = io.coalescedSkip
  io.coalescedSkip = 0
  for (let i = 0; i < skip; i++) recordServerTickDropped(now)
  io.lastHiddenCoalesceApplyMs = now
  io.handlers.onTick(pending.tick, pending.wire)
  const after = performance.now()
  if (
    io.pendingTick &&
    after - io.lastHiddenCoalesceApplyMs >= HIDDEN_TICK_COALESCE_MIN_MS
  ) {
    flushCoalescedPendingTick(io, after)
  }
}

export function deliverTick(io: SyncIo, tick: Tick, wire: TickWireMeta): void {
  if (io.coalesceHiddenTicks && playWindowInactive()) {
    if (io.pendingTick) io.coalescedSkip += 1
    io.pendingTick = { tick, wire }
    const now = performance.now()
    if (now - io.lastHiddenCoalesceApplyMs >= HIDDEN_TICK_COALESCE_MIN_MS) {
      flushCoalescedPendingTick(io, now)
    }
    return
  }
  if (io.pendingTick) {
    const skip = io.coalescedSkip
    io.coalescedSkip = 0
    const now = performance.now()
    for (let i = 0; i < skip; i++) recordServerTickDropped(now)
    recordServerTickDropped(now)
    io.pendingTick = null
    io.lastHiddenCoalesceApplyMs = 0
  }
  io.handlers.onTick(tick, wire)
}

export function handleFrame(io: SyncIo, frame: StreamFrame): void {
  if (frame.body.case !== 'server') return
  dispatchServer(io, frame.body.value)
}

export function dispatchServer(io: SyncIo, envelope: ServerEnvelope): void {
  const sessionElapsedMs = Number(envelope.sessionElapsedMs)
  if (Number.isFinite(sessionElapsedMs) && sessionElapsedMs >= 0) {
    const clock = setServerSessionElapsedMs(sessionElapsedMs)
    if (clock.status === 'regressed') {
      event('networking', 'game_session_clock_regressed', {
        [SESSION_ID_ATTR]: io.gameId,
        previousMs: clock.previousMs,
        offeredMs: clock.offeredMs,
        regressionMs: clock.regressionMs,
        serverSeq: Number(envelope.seq),
      })
    } else if (clock.status === 'catch_up') {
      event('networking', 'game_session_clock_catch_up', {
        [SESSION_ID_ATTR]: io.gameId,
        previousMs: clock.previousMs,
        offeredMs: clock.offeredMs,
        jumpMs: clock.jumpMs,
        serverSeq: Number(envelope.seq),
      })
    }
  }
  switch (envelope.body.case) {
    case 'welcome': {
      const welcome = envelope.body.value
      clearServerTickIngressStats()
      event('networking', 'game_play_welcome', {
        [SESSION_ID_ATTR]: io.gameId,
        [PLAYER_ID_ATTR]: io.playerId,
        transport: io.transport?.kind ?? 'none',
        playerCount: welcome.players.length,
        holdingCount: welcome.holdings.length,
        hasBoard: Boolean(welcome.board),
        boardPieces: welcome.board?.pieces.length ?? 0,
      })
      io.handlers.onWelcome(
        welcome,
        envelope.seq,
        Number(envelope.serverTimeMs),
      )
      break
    }
    case 'tick': {
      const tickBody = envelope.body.value
      recordServerTickReceived()
      // Unfocused windows (side‑by‑side) may under‑export OTEL; prove wire delivery.
      if (playWindowInactive()) {
        event('networking', 'game_relay_tick_envelope', {
          [SESSION_ID_ATTR]: io.gameId,
          tickId: Number(tickBody.tickId),
          boardRev: Number(tickBody.boardRev),
          [SESSION_ELAPSED_MS_ATTR]: sessionElapsedMs,
        })
      }
      const wireMeta: TickWireMeta = {
        serverTimeMs: envelope.serverTimeMs,
        sessionElapsedMs: envelope.sessionElapsedMs,
        receivedAtMs: performance.now(),
      }
      deliverTick(io, tickBody, wireMeta)
      if (import.meta.env.DEV && playWindowInactive()) {
        const diagNow = performance.now()
        if (diagNow - io.lastTickDiagAtMs >= 1000) {
          io.lastTickDiagAtMs = diagNow
          void import('../dev/otelDiagLog.ts').then(({ otelDiagLog }) =>
            otelDiagLog('tick_rx', {
              tickId: Number(tickBody.tickId),
              boardRev: Number(tickBody.boardRev),
              sessMs: sessionElapsedMs,
            }),
          )
        }
      }
      break
    }
    case 'poseSnapshot':
      io.handlers.onPoseSnapshot(envelope.body.value)
      break
    case 'missingUpdates':
      io.handlers.onMissingUpdates(envelope.body.value)
      break
    case 'claimResult': {
      const result = envelope.body.value
      event('networking', 'game_claim_result', {
        [SESSION_ID_ATTR]: io.gameId,
        accepted: result.accepted,
        granted: result.grantedPieceIndices.length,
        denied: result.deniedPieceIndices.length,
        clientClaimId: Number(result.clientClaimId),
        holderPlayerId: result.holderPlayerId || undefined,
      })
      io.handlers.onClaimResult(result)
      break
    }
    case 'mergeResult': {
      const result = envelope.body.value
      event('networking', 'game_merge_result', {
        [SESSION_ID_ATTR]: io.gameId,
        accepted: result.accepted,
        clientMergeId: Number(result.clientMergeId),
        resultingGroupId: result.resultingGroupId,
        rejectReason: result.rejectReason || undefined,
      })
      io.handlers.onMergeResult(result)
      break
    }
    case 'presence': {
      const presence = envelope.body.value
      event('networking', 'game_presence', {
        [SESSION_ID_ATTR]: io.gameId,
        playerCount: presence.players.length,
        removed: presence.removedPlayerIds.length,
      })
      io.handlers.onPresence(presence)
      break
    }
    case 'gameEvent': {
      const gameEvent = envelope.body.value
      event('networking', 'game_event', {
        [SESSION_ID_ATTR]: io.gameId,
        kind: gameEvent.kind,
        hasBoard: Boolean(gameEvent.board),
      })
      io.handlers.onGameEvent(gameEvent)
      break
    }
    case 'untangleVote': {
      io.handlers.onUntangleVote(envelope.body.value, envelope.seq)
      break
    }
    case 'releaseHoldVote': {
      io.handlers.onReleaseHoldVote(envelope.body.value, envelope.seq)
      break
    }
    case 'fixEdgeVote': {
      io.handlers.onFixEdgeVote(envelope.body.value, envelope.seq)
      break
    }
    case 'heartbeatAck': {
      const ack = envelope.body.value
      if (io.pendingHeartbeat && io.pendingHeartbeat.nonce === ack.nonce) {
        const rtt = Math.round(performance.now() - io.pendingHeartbeat.sentAt)
        io.pendingHeartbeat = null
        // Only emit when RTT looks unhealthy — avoids 2.5s spam.
        if (rtt >= 200) {
          event('networking', 'game_heartbeat_slow', {
            [SESSION_ID_ATTR]: io.gameId,
            rttMs: rtt,
          })
        }
        io.handlers.onHeartbeatAck(rtt)
      }
      break
    }
    default:
      break
  }
}
