import {
  event,
  PLAYER_ID_ATTR,
  SESSION_ID_ATTR,
  setServerSessionElapsedMs,
  withSpan,
} from '../otel/index.ts'
import { clearServerTickIngressStats } from '../dev/tickIngressStats.ts'
import type { PlayEndpoints } from './gameClient.ts'
import { isWebTransportEnabled } from '../core/transportPrefs.ts'
import { dialPlayTransport } from './playTransport.ts'
import { PlayWtRecover } from './syncWtRecover.ts'
import {
  sendClaim as writeClaim,
  sendCursor as writeCursor,
  sendMerge as writeMerge,
  sendMoveHeld as writeMoveHeld,
  sendRelease as writeRelease,
  sendRotate as writeRotate,
  sendMissingUpdates as writeMissingUpdates,
  sendResync as writeResync,
  sendTelemetry as writeTelemetry,
  sendRequestUntangle as writeRequestUntangle,
  sendCastUntangleVote as writeCastUntangleVote,
  sendVetoUntangle as writeVetoUntangle,
  sendUntangleVoteConfig as writeUntangleVoteConfig,
  sendRequestReleaseHold as writeRequestReleaseHold,
  sendCastReleaseHoldVote as writeCastReleaseHoldVote,
  sendVetoReleaseHold as writeVetoReleaseHold,
  sendRequestFixEdge as writeRequestFixEdge,
  sendCastFixEdgeVote as writeCastFixEdgeVote,
  sendVetoFixEdge as writeVetoFixEdge,
} from './syncSend.ts'
import {
  cancelCoalescedTickFlush,
  flushHiddenCoalescedTicksIfDue as flushHidden,
  handleFrame,
  handleMotion,
  startHeartbeat,
  stopHeartbeat,
} from './syncInbound.ts'
import type { MotionSample } from './gen/game_pb.ts'
import type { PieceStateJson } from './gameClient.ts'
import type {
  GameSyncSessionOptions,
  SyncHandlers,
  SyncIo,
} from './syncTypes.ts'

export type {
  GameSyncSessionOptions,
  SyncHandlers,
  TickWireMeta,
} from './syncTypes.ts'

export class GameSyncSession {
  private readonly io: SyncIo
  private endpoints: PlayEndpoints | null = null
  private forceWebsocket = false
  private readonly recover: PlayWtRecover

  constructor(
    gameId: string,
    playerId: string,
    handlers: SyncHandlers,
    options: GameSyncSessionOptions = {},
  ) {
    this.io = {
      transport: null,
      seq: 1n,
      closed: false,
      connectEpoch: 0,
      heartbeatTimer: 0,
      pendingHeartbeat: null,
      lastTickDiagAtMs: 0,
      gameId,
      playerId,
      handlers,
      coalesceHiddenTicks: options.coalesceHiddenTicks ?? false,
      pendingTick: null,
      coalescedSkip: 0,
      lastHiddenCoalesceApplyMs: 0,
    }
    this.recover = new PlayWtRecover({
      gameId,
      closed: () => this.io.closed,
      websocketForced: () => this.forceWebsocket,
      setWebsocketForced: (forced) => {
        this.forceWebsocket = forced
      },
      playWebTransportUrl: () => this.endpoints?.webtransportUrl,
      reconnect: () => this.reconnect(),
      transportKind: () => this.transportKind,
      preferWebsocket: () => this.preferWebsocket(),
    })
  }

  get transportKind() {
    return this.io.transport?.kind ?? null
  }

  get websocketForced() {
    return this.forceWebsocket
  }

  /** Stay on WebSocket for later dials until WebTransport is stable again. */
  preferWebsocket(): void {
    this.forceWebsocket = true
    this.recover.start()
  }

  async connect(endpoints: PlayEndpoints): Promise<void> {
    if (this.io.closed) return
    this.endpoints = endpoints
    this.io.connectEpoch += 1
    const epoch = this.io.connectEpoch
    const previous = this.io.transport
    this.io.transport = null
    stopHeartbeat(this.io)
    previous?.close()
    await withSpan(
      'networking',
      'game_play_connect',
      async (span) => {
        span.setAttributes({
          [SESSION_ID_ATTR]: this.io.gameId,
          [PLAYER_ID_ATTR]: this.io.playerId,
        })
        const transport = await dialPlayTransport(
          endpoints,
          {
            onInputFrame: (frame) => handleFrame(this.io, frame),
            onWorldFrame: (frame) => handleFrame(this.io, frame),
            onMotion: (bytes) => handleMotion(this.io, bytes),
            onClose: (reason) => {
              if (epoch !== this.io.connectEpoch) return
              stopHeartbeat(this.io)
              setServerSessionElapsedMs(null)
              clearServerTickIngressStats()
              const closedKind = this.io.transport?.kind ?? 'none'
              event('networking', 'game_play_close', {
                [SESSION_ID_ATTR]: this.io.gameId,
                [PLAYER_ID_ATTR]: this.io.playerId,
                transport: closedKind,
                reason,
              })
              if (closedKind === 'webtransport') this.preferWebsocket()
              this.io.handlers.onClose(reason)
            },
          },
          { forceWebsocket: this.forceWebsocket },
        )
        if (epoch !== this.io.connectEpoch || this.io.closed) {
          transport.close()
          return
        }
        this.io.transport = transport
        span.setAttribute('transport', transport.kind)
        startHeartbeat(this.io)
        if (
          transport.kind === 'websocket' &&
          isWebTransportEnabled() &&
          Boolean(endpoints.webtransportUrl)
        ) {
          this.preferWebsocket()
        } else if (transport.kind === 'webtransport') {
          this.recover.stop()
        }
      },
      {
        [SESSION_ID_ATTR]: this.io.gameId,
        [PLAYER_ID_ATTR]: this.io.playerId,
      },
    )
  }

  /** Dial again on the stored endpoints. Leaves the session open. */
  async reconnect(): Promise<void> {
    if (!this.endpoints || this.io.closed) return
    await this.connect(this.endpoints)
  }

  close(): void {
    if (this.io.closed) return
    this.io.closed = true
    this.recover.stop()
    cancelCoalescedTickFlush(this.io)
    stopHeartbeat(this.io)
    const kind = this.io.transport?.kind ?? 'none'
    this.io.transport?.close()
    this.io.transport = null
    clearServerTickIngressStats()
    event('networking', 'game_play_close', {
      [SESSION_ID_ATTR]: this.io.gameId,
      [PLAYER_ID_ATTR]: this.io.playerId,
      transport: kind,
      reason: 'local',
    })
  }

  sendCursor(motion: MotionSample): void {
    writeCursor(this.io, motion)
  }

  sendClaim(
    pieceIndices: number[],
    anchorPieceIndex: number,
    clientClaimId: bigint,
  ): void {
    writeClaim(this.io, pieceIndices, anchorPieceIndex, clientClaimId)
  }

  sendMoveHeld(input: {
    anchorPieceIndex: number
    groupId: number
    members?: number[]
    motion: MotionSample
  }): void {
    writeMoveHeld(this.io, input)
  }

  sendRelease(poses: PieceStateJson[], pieceIndices: number[] = []): void {
    writeRelease(this.io, poses, pieceIndices)
  }

  sendRotate(input: {
    anchorPieceIndex: number
    groupId: number
    quarterTurns: number
  }): void {
    writeRotate(this.io, input)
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
    writeMerge(this.io, input)
  }

  sendResync(lastTickId: bigint, lastBoardRev: bigint): void {
    writeResync(this.io, lastTickId, lastBoardRev)
  }

  sendTelemetry(otlpProtobuf: Uint8Array): boolean {
    return writeTelemetry(this.io, otlpProtobuf)
  }

  sendRequestUntangle(): void {
    writeRequestUntangle(this.io)
  }

  sendCastUntangleVote(approve: boolean): void {
    writeCastUntangleVote(this.io, approve)
  }

  sendVetoUntangle(approve: boolean): void {
    writeVetoUntangle(this.io, approve)
  }

  sendUntangleVoteConfig(approvalPercent: number, timeoutMs: number): void {
    writeUntangleVoteConfig(this.io, approvalPercent, timeoutMs)
  }

  sendRequestReleaseHold(groupId: number, anchorPieceIndex: number): void {
    writeRequestReleaseHold(this.io, groupId, anchorPieceIndex)
  }

  sendCastReleaseHoldVote(approve: boolean): void {
    writeCastReleaseHoldVote(this.io, approve)
  }

  sendVetoReleaseHold(approve: boolean): void {
    writeVetoReleaseHold(this.io, approve)
  }

  sendRequestFixEdge(): void {
    writeRequestFixEdge(this.io)
  }

  sendCastFixEdgeVote(approve: boolean): void {
    writeCastFixEdgeVote(this.io, approve)
  }

  sendVetoFixEdge(approve: boolean): void {
    writeVetoFixEdge(this.io, approve)
  }

  sendMissingUpdates(req: {
    missingUpdateId: string
    latestReceivedPacket: bigint
    missingPackets: bigint[]
    earliestUninterruptedPacket: bigint
  }): void {
    writeMissingUpdates(this.io, req)
  }

  flushHiddenCoalescedTicksIfDue(now: number = performance.now()): void {
    flushHidden(this.io, now)
  }
}
