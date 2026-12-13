import {
  event,
  PLAYER_ID_ATTR,
  SESSION_ID_ATTR,
  setServerSessionElapsedMs,
  withSpan,
} from '../otel/index.ts'
import { clearServerTickIngressStats } from '../dev/tickIngressStats.ts'
import type { PlayEndpoints } from './gameClient.ts'
import { dialPlayTransport } from './playTransport.ts'
import {
  sendClaim as writeClaim,
  sendCursor as writeCursor,
  sendMerge as writeMerge,
  sendMoveHeld as writeMoveHeld,
  sendRelease as writeRelease,
  sendMissingUpdates as writeMissingUpdates,
  sendResync as writeResync,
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
  }

  get transportKind() {
    return this.io.transport?.kind ?? null
  }

  async connect(endpoints: PlayEndpoints): Promise<void> {
    if (this.io.closed) return
    await withSpan(
      'networking',
      'game_play_connect',
      async (span) => {
        span.setAttributes({
          [SESSION_ID_ATTR]: this.io.gameId,
          [PLAYER_ID_ATTR]: this.io.playerId,
        })
        this.io.transport = await dialPlayTransport(endpoints, {
          onInputFrame: (frame) => handleFrame(this.io, frame),
          onWorldFrame: (frame) => handleFrame(this.io, frame),
          onMotion: (bytes) => handleMotion(this.io, bytes),
          onClose: (reason) => {
            stopHeartbeat(this.io)
            setServerSessionElapsedMs(null)
            clearServerTickIngressStats()
            event('networking', 'game_play_close', {
              [SESSION_ID_ATTR]: this.io.gameId,
              [PLAYER_ID_ATTR]: this.io.playerId,
              transport: this.io.transport?.kind ?? 'none',
              reason,
            })
            this.io.handlers.onClose(reason)
          },
        })
        span.setAttribute('transport', this.io.transport.kind)
        startHeartbeat(this.io)
      },
      {
        [SESSION_ID_ATTR]: this.io.gameId,
        [PLAYER_ID_ATTR]: this.io.playerId,
      },
    )
  }

  close(): void {
    if (this.io.closed) return
    this.io.closed = true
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
