import { create } from '@bufbuild/protobuf'
import {
  CastFixEdgeVoteSchema,
  CastUntangleVoteSchema,
  ClientEnvelopeSchema,
  RequestFixEdgeSchema,
  RequestUntangleSchema,
  SetUntangleVoteConfigSchema,
  UntangleVoteConfigSchema,
  VetoFixEdgeSchema,
  VetoUntangleSchema,
  RequestReleaseHoldSchema,
  CastReleaseHoldVoteSchema,
  VetoReleaseHoldSchema,
} from './gen/game_pb.ts'
import { StreamKind } from './gen/game_pb.ts'
import { event, SESSION_ID_ATTR } from '../otel/index.ts'
import type { SyncIo } from './syncTypes.ts'
import { sendClient } from './syncSend.ts'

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

export function sendRequestFixEdge(io: SyncIo): void {
  event('networking', 'game_fix_edge_request', {
    [SESSION_ID_ATTR]: io.gameId,
  })
  sendClient(
    io,
    StreamKind.INPUT,
    create(ClientEnvelopeSchema, {
      body: {
        case: 'requestFixEdge',
        value: create(RequestFixEdgeSchema, {}),
      },
    }),
  )
}

export function sendCastFixEdgeVote(io: SyncIo, approve: boolean): void {
  sendClient(
    io,
    StreamKind.INPUT,
    create(ClientEnvelopeSchema, {
      body: {
        case: 'castFixEdgeVote',
        value: create(CastFixEdgeVoteSchema, { approve }),
      },
    }),
  )
}

export function sendVetoFixEdge(io: SyncIo, approve: boolean): void {
  sendClient(
    io,
    StreamKind.INPUT,
    create(ClientEnvelopeSchema, {
      body: {
        case: 'vetoFixEdge',
        value: create(VetoFixEdgeSchema, { approve }),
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
