import { create, fromBinary, toBinary } from '@bufbuild/protobuf'
import {
  ClaimControlSchema,
  ClientEnvelopeSchema,
  CursorUpdateSchema,
  HeartbeatSchema,
  MergeGroupsSchema,
  MotionDatagramSchema,
  MoveHeldSchema,
  PieceStateSchema,
  ReleaseControlSchema,
  ResyncRequestSchema,
  StreamFrameSchema,
  StreamKind,
  type ClaimResult,
  type ClientEnvelope,
  type GameEvent,
  type MergeResult,
  type PoseFanout,
  type PoseSnapshot,
  type PresenceUpdate,
  type ServerEnvelope,
  type MotionSample,
  type StreamFrame,
  type Tick,
  type Welcome,
} from './gen/game_pb.ts'
import {
  event,
  PLAYER_ID_ATTR,
  SESSION_ELAPSED_MS_ATTR,
  SESSION_ID_ATTR,
  setServerSessionElapsedMs,
  withSpan,
} from '../otel/index.ts'
import { HEARTBEAT_INTERVAL_MS } from '../core/config.ts'
import { playWindowInactive } from '../core/tabVisibility.ts'
import {
  clearServerTickIngressStats,
  recordServerTickDropped,
  recordServerTickReceived,
} from '../dev/tickIngressStats.ts'
import { dialPlayTransport, type PlayTransport } from './playTransport.ts'
import type { PlayEndpoints, PieceStateJson } from './gameClient.ts'

/** Wall + session clock when a Tick envelope arrived (world stream). */
export type TickWireMeta = {
  serverTimeMs: bigint
  sessionElapsedMs: bigint
  receivedAtMs: number
}

export type GameSyncSessionOptions = {
  /**
   * Unfocused play window: apply the latest tick at ~room rate (not rAF — rAF is
   * throttled to ~1 Hz on background tabs and starves applies).
   */
  coalesceHiddenTicks?: boolean
}

/** Cap hidden-window tick applies ≈ server room ticker (50 ms ≈ 20 Hz). */
const HIDDEN_TICK_COALESCE_MIN_MS = 48

export type SyncHandlers = {
  onWelcome: (welcome: Welcome) => void
  onTick: (tick: Tick, wire?: TickWireMeta) => void
  onPoseSnapshot: (snapshot: PoseSnapshot) => void
  onPoseFanout: (fanout: PoseFanout) => void
  onClaimResult: (result: ClaimResult) => void
  onMergeResult: (result: MergeResult) => void
  onPresence: (presence: PresenceUpdate) => void
  onGameEvent: (event: GameEvent) => void
  onHeartbeatAck: (rttMs: number) => void
  onClose: (reason: string) => void
}

export class GameSyncSession {
  private transport: PlayTransport | null = null
  private seq = 1n
  private closed = false
  private heartbeatTimer = 0
  private pendingHeartbeat: { nonce: string; sentAt: number } | null = null
  private lastTickDiagAtMs = 0
  private readonly gameId: string
  private readonly playerId: string
  private readonly handlers: SyncHandlers
  private readonly coalesceHiddenTicks: boolean
  private pendingTick: { tick: Tick; wire: TickWireMeta } | null = null
  private coalescedSkip = 0
  private lastHiddenCoalesceApplyMs = 0

  constructor(
    gameId: string,
    playerId: string,
    handlers: SyncHandlers,
    options: GameSyncSessionOptions = {},
  ) {
    this.gameId = gameId
    this.playerId = playerId
    this.handlers = handlers
    this.coalesceHiddenTicks = options.coalesceHiddenTicks ?? false
  }

  get transportKind(): PlayTransport['kind'] | null {
    return this.transport?.kind ?? null
  }

  async connect(endpoints: PlayEndpoints): Promise<void> {
    if (this.closed) return
    await withSpan(
      'networking',
      'game_play_connect',
      async (span) => {
        span.setAttributes({
          [SESSION_ID_ATTR]: this.gameId,
          [PLAYER_ID_ATTR]: this.playerId,
        })
        this.transport = await dialPlayTransport(endpoints, {
          onInputFrame: (frame) => this.handleFrame(frame),
          onWorldFrame: (frame) => this.handleFrame(frame),
          onMotion: (bytes) => this.handleMotion(bytes),
          onClose: (reason) => {
            this.stopHeartbeat()
            setServerSessionElapsedMs(null)
            clearServerTickIngressStats()
            event('networking', 'game_play_close', {
              [SESSION_ID_ATTR]: this.gameId,
              [PLAYER_ID_ATTR]: this.playerId,
              transport: this.transport?.kind ?? 'none',
              reason,
            })
            this.handlers.onClose(reason)
          },
        })
        span.setAttribute('transport', this.transport.kind)
        this.startHeartbeat()
      },
      {
        [SESSION_ID_ATTR]: this.gameId,
        [PLAYER_ID_ATTR]: this.playerId,
      },
    )
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.cancelCoalescedTickFlush()
    this.stopHeartbeat()
    const kind = this.transport?.kind ?? 'none'
    this.transport?.close()
    this.transport = null
    clearServerTickIngressStats()
    event('networking', 'game_play_close', {
      [SESSION_ID_ATTR]: this.gameId,
      [PLAYER_ID_ATTR]: this.playerId,
      transport: kind,
      reason: 'local',
    })
  }

  sendCursor(motion: MotionSample): void {
    const envelope = create(ClientEnvelopeSchema, {
      body: {
        case: 'cursor',
        value: create(CursorUpdateSchema, {
          motion,
        }),
      },
    })
    if (this.transport?.kind === 'webtransport') {
      this.sendMotionClient(envelope)
      return
    }
    this.sendClient(StreamKind.INPUT, envelope)
  }

  sendClaim(
    pieceIndices: number[],
    anchorPieceIndex: number,
    clientClaimId: bigint,
  ): void {
    event('networking', 'game_claim_send', {
      [SESSION_ID_ATTR]: this.gameId,
      pieceCount: pieceIndices.length,
      anchorPieceIndex,
      clientClaimId: Number(clientClaimId),
    })
    this.sendClient(
      StreamKind.INPUT,
      create(ClientEnvelopeSchema, {
        body: {
          case: 'claim',
          value: create(ClaimControlSchema, {
            pieceIndices,
            anchorPieceIndex,
            clientClaimId,
          }),
        },
      }),
    )
  }

  sendMoveHeld(input: {
    anchorPieceIndex: number
    groupId: number
    members?: number[]
    motion: MotionSample
  }): void {
    const envelope = create(ClientEnvelopeSchema, {
      body: {
        case: 'moveHeld',
        value: create(MoveHeldSchema, {
          anchorPieceIndex: input.anchorPieceIndex,
          groupId: input.groupId,
          memberPieceIndices: input.members ?? [],
          motion: input.motion,
        }),
      },
    })
    if (this.transport?.kind === 'webtransport') {
      this.sendMotionClient(envelope)
      return
    }
    this.sendClient(StreamKind.INPUT, envelope)
  }

  sendRelease(poses: PieceStateJson[], pieceIndices: number[] = []): void {
    this.sendClient(
      StreamKind.INPUT,
      create(ClientEnvelopeSchema, {
        body: {
          case: 'release',
          value: create(ReleaseControlSchema, {
            pieceIndices,
            finalPoses: poses.map((pose) =>
              create(PieceStateSchema, {
                pieceIndex: pose.pieceIndex,
                xQ: pose.xQ,
                yQ: pose.yQ,
                groupId: pose.groupId,
                rev: pose.rev,
              }),
            ),
          }),
        },
      }),
    )
  }

  sendMerge(input: {
    movingGroupId: number
    targetGroupId: number
    movingMembers: number[]
    targetMembers: number[]
    movingAnchorXQ: number
    movingAnchorYQ: number
    clientMergeId: bigint
  }): void {
    event('networking', 'game_merge_send', {
      [SESSION_ID_ATTR]: this.gameId,
      movingGroupId: input.movingGroupId,
      targetGroupId: input.targetGroupId,
      movingMembers: input.movingMembers.length,
      targetMembers: input.targetMembers.length,
      clientMergeId: Number(input.clientMergeId),
    })
    this.sendClient(
      StreamKind.INPUT,
      create(ClientEnvelopeSchema, {
        body: {
          case: 'merge',
          value: create(MergeGroupsSchema, {
            movingGroupId: input.movingGroupId,
            targetGroupId: input.targetGroupId,
            movingMemberIndices: input.movingMembers,
            targetMemberIndices: input.targetMembers,
            movingAnchorXQ: input.movingAnchorXQ,
            movingAnchorYQ: input.movingAnchorYQ,
            clientMergeId: input.clientMergeId,
          }),
        },
      }),
    )
  }

  sendResync(lastTickId: bigint, lastBoardRev: bigint): void {
    event('networking', 'game_resync_send', {
      [SESSION_ID_ATTR]: this.gameId,
      lastTickId: Number(lastTickId),
      lastBoardRev: Number(lastBoardRev),
    })
    this.sendClient(
      StreamKind.WORLD,
      create(ClientEnvelopeSchema, {
        body: {
          case: 'resync',
          value: create(ResyncRequestSchema, {
            lastTickId,
            lastBoardRev,
          }),
        },
      }),
    )
  }

  private sendMotionClient(partial: ClientEnvelope): void {
    if (!this.transport || this.closed) return
    const seq = this.seq
    this.seq += 1n
    const envelope = create(ClientEnvelopeSchema, {
      ...partial,
      gameId: this.gameId,
      playerId: this.playerId,
      seq,
      clientTimeMs: BigInt(Math.floor(performance.now())),
    })
    const datagram = create(MotionDatagramSchema, {
      seq,
      timeMs: BigInt(Date.now()),
      body: { case: 'client', value: envelope },
    })
    this.transport.sendMotion(toBinary(MotionDatagramSchema, datagram))
  }

  private handleMotion(bytes: Uint8Array): void {
    let datagram
    try {
      datagram = fromBinary(MotionDatagramSchema, bytes)
    } catch {
      return
    }
    if (datagram.body.case !== 'poses') return
    this.handlers.onPoseFanout(datagram.body.value)
  }

  private sendClient(stream: StreamKind, partial: ClientEnvelope): void {
    if (!this.transport || this.closed) return
    const seq = this.seq
    this.seq += 1n
    const envelope = create(ClientEnvelopeSchema, {
      ...partial,
      gameId: this.gameId,
      playerId: this.playerId,
      seq,
      clientTimeMs: BigInt(Math.floor(performance.now())),
    })
    const frame = create(StreamFrameSchema, {
      stream,
      seq,
      timeMs: BigInt(Date.now()),
      body: { case: 'client', value: envelope },
    })
    if (stream === StreamKind.WORLD) this.transport.sendWorld(frame)
    else this.transport.sendInput(frame)
  }

  private startHeartbeat(): void {
    this.stopHeartbeat()
    this.heartbeatTimer = window.setInterval(() => {
      const nonce = crypto.randomUUID().slice(0, 8)
      this.pendingHeartbeat = { nonce, sentAt: performance.now() }
      this.sendClient(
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

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      window.clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = 0
    }
  }

  private cancelCoalescedTickFlush(): void {
    this.pendingTick = null
    this.coalescedSkip = 0
    this.lastHiddenCoalesceApplyMs = 0
  }

  /** Paint / focus backup: flush coalesced wire without waiting for the next frame. */
  flushHiddenCoalescedTicksIfDue(now: number = performance.now()): void {
    if (!this.coalesceHiddenTicks || !playWindowInactive()) return
    if (!this.pendingTick) return
    if (now - this.lastHiddenCoalesceApplyMs >= HIDDEN_TICK_COALESCE_MIN_MS) {
      this.flushCoalescedPendingTick(now)
    }
  }

  private flushCoalescedPendingTick(now: number): void {
    const pending = this.pendingTick
    if (!pending) return
    this.pendingTick = null
    const skip = this.coalescedSkip
    this.coalescedSkip = 0
    for (let i = 0; i < skip; i++) recordServerTickDropped(now)
    this.lastHiddenCoalesceApplyMs = now
    this.handlers.onTick(pending.tick, pending.wire)
    const after = performance.now()
    if (
      this.pendingTick &&
      after - this.lastHiddenCoalesceApplyMs >= HIDDEN_TICK_COALESCE_MIN_MS
    ) {
      this.flushCoalescedPendingTick(after)
    }
  }

  private deliverTick(tick: Tick, wire: TickWireMeta): void {
    if (this.coalesceHiddenTicks && playWindowInactive()) {
      if (this.pendingTick) this.coalescedSkip += 1
      this.pendingTick = { tick, wire }
      const now = performance.now()
      if (now - this.lastHiddenCoalesceApplyMs >= HIDDEN_TICK_COALESCE_MIN_MS) {
        this.flushCoalescedPendingTick(now)
      }
      return
    }
    if (this.pendingTick) {
      const skip = this.coalescedSkip
      this.coalescedSkip = 0
      const now = performance.now()
      for (let i = 0; i < skip; i++) recordServerTickDropped(now)
      recordServerTickDropped(now)
      this.pendingTick = null
      this.lastHiddenCoalesceApplyMs = 0
    }
    this.handlers.onTick(tick, wire)
  }

  private handleFrame(frame: StreamFrame): void {
    if (frame.body.case !== 'server') return
    this.dispatchServer(frame.body.value)
  }

  private dispatchServer(envelope: ServerEnvelope): void {
    const sessionElapsedMs = Number(envelope.sessionElapsedMs)
    if (Number.isFinite(sessionElapsedMs) && sessionElapsedMs >= 0) {
      const clock = setServerSessionElapsedMs(sessionElapsedMs)
      if (clock.status === 'regressed') {
        event('networking', 'game_session_clock_regressed', {
          [SESSION_ID_ATTR]: this.gameId,
          previousMs: clock.previousMs,
          offeredMs: clock.offeredMs,
          regressionMs: clock.regressionMs,
          serverSeq: Number(envelope.seq),
        })
      } else if (clock.status === 'catch_up') {
        event('networking', 'game_session_clock_catch_up', {
          [SESSION_ID_ATTR]: this.gameId,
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
          [SESSION_ID_ATTR]: this.gameId,
          [PLAYER_ID_ATTR]: this.playerId,
          transport: this.transport?.kind ?? 'none',
          playerCount: welcome.players.length,
          holdingCount: welcome.holdings.length,
          hasBoard: Boolean(welcome.board),
          boardPieces: welcome.board?.pieces.length ?? 0,
        })
        this.handlers.onWelcome(welcome)
        break
      }
      case 'tick': {
        const tickBody = envelope.body.value
        recordServerTickReceived()
        // Unfocused windows (side‑by‑side) may under‑export OTEL; prove wire delivery.
        if (playWindowInactive()) {
          event('networking', 'game_relay_tick_envelope', {
            [SESSION_ID_ATTR]: this.gameId,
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
        this.deliverTick(tickBody, wireMeta)
        if (import.meta.env.DEV && playWindowInactive()) {
          const diagNow = performance.now()
          if (diagNow - this.lastTickDiagAtMs >= 1000) {
            this.lastTickDiagAtMs = diagNow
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
        this.handlers.onPoseSnapshot(envelope.body.value)
        break
      case 'claimResult': {
        const result = envelope.body.value
        event('networking', 'game_claim_result', {
          [SESSION_ID_ATTR]: this.gameId,
          accepted: result.accepted,
          granted: result.grantedPieceIndices.length,
          denied: result.deniedPieceIndices.length,
          clientClaimId: Number(result.clientClaimId),
          holderPlayerId: result.holderPlayerId || undefined,
        })
        this.handlers.onClaimResult(result)
        break
      }
      case 'mergeResult': {
        const result = envelope.body.value
        event('networking', 'game_merge_result', {
          [SESSION_ID_ATTR]: this.gameId,
          accepted: result.accepted,
          clientMergeId: Number(result.clientMergeId),
          resultingGroupId: result.resultingGroupId,
          rejectReason: result.rejectReason || undefined,
        })
        this.handlers.onMergeResult(result)
        break
      }
      case 'presence': {
        const presence = envelope.body.value
        event('networking', 'game_presence', {
          [SESSION_ID_ATTR]: this.gameId,
          playerCount: presence.players.length,
          removed: presence.removedPlayerIds.length,
        })
        this.handlers.onPresence(presence)
        break
      }
      case 'gameEvent': {
        const gameEvent = envelope.body.value
        event('networking', 'game_event', {
          [SESSION_ID_ATTR]: this.gameId,
          kind: gameEvent.kind,
          hasBoard: Boolean(gameEvent.board),
        })
        this.handlers.onGameEvent(gameEvent)
        break
      }
      case 'heartbeatAck': {
        const ack = envelope.body.value
        if (
          this.pendingHeartbeat &&
          this.pendingHeartbeat.nonce === ack.nonce
        ) {
          const rtt = Math.round(
            performance.now() - this.pendingHeartbeat.sentAt,
          )
          this.pendingHeartbeat = null
          // Only emit when RTT looks unhealthy — avoids 2.5s spam.
          if (rtt >= 200) {
            event('networking', 'game_heartbeat_slow', {
              [SESSION_ID_ATTR]: this.gameId,
              rttMs: rtt,
            })
          }
          this.handlers.onHeartbeatAck(rtt)
        }
        break
      }
      default:
        break
    }
  }
}
