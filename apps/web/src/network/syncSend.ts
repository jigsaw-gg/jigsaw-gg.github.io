import { create, toBinary } from '@bufbuild/protobuf'
import {
  ClaimControlSchema,
  ClientEnvelopeSchema,
  ClientTelemetryBatchSchema,
  CursorUpdateSchema,
  MergeGroupsSchema,
  MotionDatagramSchema,
  MoveHeldSchema,
  PieceStateSchema,
  ReleaseControlSchema,
  RotateHeldSchema,
  GetMissingUpdatesSchema,
  ResyncRequestSchema,
  RequestUntangleSchema,
  CastUntangleVoteSchema,
  VetoUntangleSchema,
  SetUntangleVoteConfigSchema,
  UntangleVoteConfigSchema,
  RequestReleaseHoldSchema,
  CastReleaseHoldVoteSchema,
  VetoReleaseHoldSchema,
  StreamFrameSchema,
  StreamKind,
  type ClientEnvelope,
  type MotionSample,
} from './gen/game_pb.ts'
import { event, SESSION_ID_ATTR } from '../otel/index.ts'
import type { PieceStateJson } from './gameClient.ts'
import type { SyncIo } from './syncTypes.ts'

export function sendCursor(io: SyncIo, motion: MotionSample): void {
  const envelope = create(ClientEnvelopeSchema, {
    body: {
      case: 'cursor',
      value: create(CursorUpdateSchema, {
        motion,
      }),
    },
  })
  if (io.transport?.kind === 'webtransport') {
    sendMotionClient(io, envelope)
    return
  }
  sendClient(io, StreamKind.INPUT, envelope)
}

export function sendClaim(
  io: SyncIo,
  pieceIndices: number[],
  anchorPieceIndex: number,
  clientClaimId: bigint,
): void {
  event('networking', 'game_claim_send', {
    [SESSION_ID_ATTR]: io.gameId,
    pieceCount: pieceIndices.length,
    anchorPieceIndex,
    clientClaimId: Number(clientClaimId),
  })
  sendClient(
    io,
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

export function sendMoveHeld(
  io: SyncIo,
  input: {
    anchorPieceIndex: number
    groupId: number
    members?: number[]
    motion: MotionSample
  },
): void {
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
  if (io.transport?.kind === 'webtransport') {
    sendMotionClient(io, envelope)
    return
  }
  sendClient(io, StreamKind.INPUT, envelope)
}

export function sendRelease(
  io: SyncIo,
  poses: PieceStateJson[],
  pieceIndices: number[] = [],
): void {
  sendClient(
    io,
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
              // Sent for completeness; the server commits x/y only here.
              rotation: pose.rotation ?? 0,
            }),
          ),
        }),
      },
    }),
  )
}

/** Turn the held group about its anchor piece by clockwise quarter turns. */
export function sendRotate(
  io: SyncIo,
  input: {
    anchorPieceIndex: number
    groupId: number
    quarterTurns: number
  },
): void {
  event('networking', 'game_rotate_send', {
    [SESSION_ID_ATTR]: io.gameId,
    anchorPieceIndex: input.anchorPieceIndex,
    groupId: input.groupId,
    quarterTurns: input.quarterTurns,
  })
  sendClient(
    io,
    StreamKind.INPUT,
    create(ClientEnvelopeSchema, {
      body: {
        case: 'rotate',
        value: create(RotateHeldSchema, {
          anchorPieceIndex: input.anchorPieceIndex,
          groupId: input.groupId,
          quarterTurns: input.quarterTurns,
        }),
      },
    }),
  )
}

export function sendMerge(
  io: SyncIo,
  input: {
    movingGroupId: number
    targetGroupId: number
    movingMembers: number[]
    targetMembers: number[]
    movingAnchorXQ: number
    movingAnchorYQ: number
    clientMergeId: bigint
  },
): void {
  event('networking', 'game_merge_send', {
    [SESSION_ID_ATTR]: io.gameId,
    movingGroupId: input.movingGroupId,
    targetGroupId: input.targetGroupId,
    movingMembers: input.movingMembers.length,
    targetMembers: input.targetMembers.length,
    clientMergeId: Number(input.clientMergeId),
  })
  sendClient(
    io,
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

export function sendMissingUpdates(
  io: SyncIo,
  req: {
    missingUpdateId: string
    latestReceivedPacket: bigint
    missingPackets: bigint[]
    earliestUninterruptedPacket: bigint
  },
): void {
  sendClient(
    io,
    StreamKind.WORLD,
    create(ClientEnvelopeSchema, {
      body: {
        case: 'missingUpdates',
        value: create(GetMissingUpdatesSchema, req),
      },
    }),
  )
}

export function sendRequestUntangle(io: SyncIo): void {
  event('networking', 'game_untangle_request', {
    [SESSION_ID_ATTR]: io.gameId,
  })
  sendClient(
    io,
    StreamKind.INPUT,
    create(ClientEnvelopeSchema, {
      body: {
        case: 'requestUntangle',
        value: create(RequestUntangleSchema, {}),
      },
    }),
  )
}

export function sendCastUntangleVote(io: SyncIo, approve: boolean): void {
  sendClient(
    io,
    StreamKind.INPUT,
    create(ClientEnvelopeSchema, {
      body: {
        case: 'castUntangleVote',
        value: create(CastUntangleVoteSchema, { approve }),
      },
    }),
  )
}

export function sendVetoUntangle(io: SyncIo, approve: boolean): void {
  sendClient(
    io,
    StreamKind.INPUT,
    create(ClientEnvelopeSchema, {
      body: {
        case: 'vetoUntangle',
        value: create(VetoUntangleSchema, { approve }),
      },
    }),
  )
}

export function sendRequestReleaseHold(
  io: SyncIo,
  groupId: number,
  anchorPieceIndex: number,
): void {
  sendClient(
    io,
    StreamKind.INPUT,
    create(ClientEnvelopeSchema, {
      body: {
        case: 'requestReleaseHold',
        value: create(RequestReleaseHoldSchema, {
          groupId,
          anchorPieceIndex,
        }),
      },
    }),
  )
}

export function sendCastReleaseHoldVote(io: SyncIo, approve: boolean): void {
  sendClient(
    io,
    StreamKind.INPUT,
    create(ClientEnvelopeSchema, {
      body: {
        case: 'castReleaseHoldVote',
        value: create(CastReleaseHoldVoteSchema, { approve }),
      },
    }),
  )
}

export function sendVetoReleaseHold(io: SyncIo, approve: boolean): void {
  sendClient(
    io,
    StreamKind.INPUT,
    create(ClientEnvelopeSchema, {
      body: {
        case: 'vetoReleaseHold',
        value: create(VetoReleaseHoldSchema, { approve }),
      },
    }),
  )
}

export function sendUntangleVoteConfig(
  io: SyncIo,
  approvalPercent: number,
  timeoutMs: number,
): void {
  sendClient(
    io,
    StreamKind.INPUT,
    create(ClientEnvelopeSchema, {
      body: {
        case: 'setUntangleVoteConfig',
        value: create(SetUntangleVoteConfigSchema, {
          config: create(UntangleVoteConfigSchema, {
            approvalPercent,
            timeoutMs,
          }),
        }),
      },
    }),
  )
}

/** Reliable input-stream OTLP batch. Returns false when the play socket is down. */
export function sendTelemetry(io: SyncIo, otlpProtobuf: Uint8Array): boolean {
  if (!io.transport || io.closed) return false
  if (otlpProtobuf.byteLength === 0) return false
  sendClient(
    io,
    StreamKind.INPUT,
    create(ClientEnvelopeSchema, {
      body: {
        case: 'telemetry',
        value: create(ClientTelemetryBatchSchema, { otlpProtobuf }),
      },
    }),
  )
  return true
}

export function sendResync(
  io: SyncIo,
  lastTickId: bigint,
  lastBoardRev: bigint,
): void {
  event('networking', 'game_resync_send', {
    [SESSION_ID_ATTR]: io.gameId,
    lastTickId: Number(lastTickId),
    lastBoardRev: Number(lastBoardRev),
  })
  sendClient(
    io,
    StreamKind.WORLD,
    create(ClientEnvelopeSchema, {
      body: {
        case: 'resync',
        value: create(ResyncRequestSchema, {
          lastTickId: lastTickId < 0n ? 0n : lastTickId,
          lastBoardRev: lastBoardRev < 0n ? 0n : lastBoardRev,
        }),
      },
    }),
  )
}

export function sendMotionClient(io: SyncIo, partial: ClientEnvelope): void {
  if (!io.transport || io.closed) return
  const seq = io.seq
  io.seq += 1n
  const envelope = create(ClientEnvelopeSchema, {
    ...partial,
    gameId: io.gameId,
    playerId: io.playerId,
    seq,
    clientTimeMs: BigInt(Math.floor(performance.now())),
  })
  const datagram = create(MotionDatagramSchema, {
    seq,
    timeMs: BigInt(Date.now()),
    body: { case: 'client', value: envelope },
  })
  io.transport.sendMotion(toBinary(MotionDatagramSchema, datagram))
}

export function sendClient(
  io: SyncIo,
  stream: StreamKind,
  partial: ClientEnvelope,
): void {
  if (!io.transport || io.closed) return
  const seq = io.seq
  io.seq += 1n
  const envelope = create(ClientEnvelopeSchema, {
    ...partial,
    gameId: io.gameId,
    playerId: io.playerId,
    seq,
    clientTimeMs: BigInt(Math.floor(performance.now())),
  })
  const frame = create(StreamFrameSchema, {
    stream,
    seq,
    timeMs: BigInt(Date.now()),
    body: { case: 'client', value: envelope },
  })
  if (stream === StreamKind.WORLD) io.transport.sendWorld(frame)
  else io.transport.sendInput(frame)
}
