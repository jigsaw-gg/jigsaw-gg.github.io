import type { HeldGroup, MissingUpdates } from '../../network/gen/game_pb.ts'
import type {
  BoardSnapshotJson,
  PlayEndpoints,
} from '../../network/gameClient.ts'
import type { GameSyncSession } from '../../network/syncSession.ts'
import type {
  WireTraceBuffer,
  WireTraceTrack,
} from '../../world/wireTraceBuffer.ts'
import type { Placement } from '../../world/placement/index.ts'
import type { MousePathSmoother } from '../../world/mousePathSmoother/index.ts'
import type {
  BuiltGeometry,
  CursorTarget,
  LocalDrag,
  RemoteCursor,
  RemoteHeld,
  RemotePresentationPhase,
  SyncApi,
} from '../../world/models.ts'
import type { PaintedPieceOtelSample } from '../../world/presentationOtel.ts'
import type { RemoteSyncDriver } from '../../world/remoteSync/driver.ts'
import { createRemoteSyncDriver } from '../../world/remoteSync/driver.ts'
import {
  readLocalWorldSyncProfile,
  type WorldSyncProfileName,
} from '../../world/syncProfile.ts'
import {
  createRelayBoardGuard,
  type RelayBoardGuard,
} from '../relayBoardGuard.ts'
import type { RelayBoardApplyContext } from '../applyTick.ts'
import { createMergeGate, type MergeGate } from './mergeGate.ts'
import type { HoldView } from '../holds.ts'
import type { ReleaseHoldVoteState } from '../releaseHold.ts'
import type { UntangleVoteState } from '../untangle.ts'
import type { FixEdgeVoteState } from '../fixEdge.ts'

export type Cell<T> = { current: T }

export type RelayRemoteWireMeta = {
  tickId: bigint
  receivedAtMs: number
  envelopeSessionElapsedMs: number
  serverTimeMs: number
  cursorClientTimeMs?: number
  heldClientTimeMs?: number
  wireX: number
  wireY: number
  cursorMotionStale: boolean
  heldMotionStale: boolean
}

export type PresencePlayer = {
  playerId: string
  displayName: string
  online: boolean
  connections?: number
}

export type WorldRunDeps = {
  sessionId: string
  playerId: string
  board: BoardSnapshotJson | null
  play: PlayEndpoints
  built: BuiltGeometry
  setTransport: (kind: 'webtransport' | 'websocket' | null) => void
  setView: (
    update:
      Placement[] | null | ((prev: Placement[] | null) => Placement[] | null),
  ) => void
  setCursors: (
    update: RemoteCursor[] | ((prev: RemoteCursor[]) => RemoteCursor[]),
  ) => void
  setRaisedGroups: (
    update:
      readonly string[] | ((prev: readonly string[]) => readonly string[]),
  ) => void
  setWireTracks: (tracks: readonly WireTraceTrack[]) => void
  setYieldNonce: (update: number | ((n: number) => number)) => void
  setRttMs: (rtt: number | null) => void
  setLinkStallSeconds: (seconds: number | null) => void
  setUntangleVote: (vote: UntangleVoteState) => void
  setUntangleAnimating: (animating: boolean) => void
  setHolds: (holds: HoldView[]) => void
  setWon: (won: boolean) => void
  setServerTimeMs: (serverTimeMs: number) => void
  setReleaseHoldVote: (vote: ReleaseHoldVoteState) => void
  setFixEdgeVote: (vote: FixEdgeVoteState) => void
  setEdgeFixed: (fixed: boolean) => void
  setEdgeGroup: (group: string | null) => void
  wireTraceBuffer: WireTraceBuffer
  restingRef: Cell<Placement[] | null>
  builtRef: Cell<BuiltGeometry | null>
  playerRef: Cell<{ id: string; name: string }>
  peerNamesRef: Cell<ReadonlyMap<string, string>>
  fallbackNameRef: Cell<string>
  applyPresenceRef: Cell<(players: PresencePlayer[]) => void>
  localDragRef: Cell<LocalDrag | null>
  holdingsRef: Cell<HeldGroup[]>
  remoteCursorRef: Cell<Map<string, CursorTarget>>
  authoritativeWireRef: Cell<Map<string, CursorTarget>>
  remoteMotionStaleRef: Cell<Map<string, boolean>>
  remoteHeldRef: Cell<Map<string, RemoteHeld>>
  remoteCursorSmoothRef: Cell<Map<string, MousePathSmoother>>
  remotePresentationRef: Cell<Map<string, RemotePresentationPhase>>
  presentationDelayMsRef: Cell<number>
  claimCounter: Cell<bigint>
  mergeCounter: Cell<bigint>
  sessionRef: Cell<GameSyncSession | null>
  api: Cell<SyncApi>
}

export type WorldRun = WorldRunDeps & {
  localSyncPreference: WorldSyncProfileName
  remoteSync: RemoteSyncDriver
  closed: boolean
  welcomeBoardApplied: boolean
  lastAppliedWorldTickId: bigint
  lastPoseTickId: bigint
  motionOnDatagram: boolean
  posePkt: Map<string, bigint>
  packetRepair: {
    reset: () => void
    stop: () => void
    observe: (packetId: bigint) => void
    latest: () => bigint
    coverThrough: (id: bigint) => void
    takeReply: (reply: MissingUpdates) => void
  } | null
  lastAppliedBoardRev: bigint
  lastWorldFreshAtMs: number
  lastLiveWorldAtMs: number
  worldSessionStartedAtMs: number
  publishedLinkStallSeconds: number | null
  lastResyncRequestAtMs: number
  lastVoteServerSeq: bigint
  lastReleaseVoteServerSeq: bigint
  lastFixEdgeVoteServerSeq: bigint
  edgeFixed: boolean
  edgeGroup: string | null
  untangleAnimating: boolean
  untanglePaintFrom: Placement[] | null
  untanglePaintAtMs: number
  lastReconnectAtMs: number
  reconnectInFlight: boolean
  websocketFallbackReconnectStarted: boolean
  lastParkingOtelAt: Map<string, number>
  lastPaintedPieceSample: Map<string, PaintedPieceOtelSample>
  pieceRevByIndex: Map<number, number>
  relayBoardGuard: RelayBoardGuard
  mergeGate: MergeGate
  lastWireHoldDriftAt: Map<string, number>
  lastWireCursorJumpRejectAt: Map<string, number>
  relayWireMetaByPlayer: Map<string, RelayRemoteWireMeta>
  lastRelayTickReceivedAtMs: number
  lastRelayLagAtTick: Map<string, number>
  lastRemoteCursorOtelAt: Map<string, number>
  lastRemotePieceOtelAt: Map<string, number>
  lastGlueBreakOtelAt: Map<string, number>
  lastCursorStuckOtelAt: Map<string, number>
  cursorStuckSample: Map<string, { x: number; y: number; sinceMs: number }>
  lastRelayUplinkOtelAt: { value: number }
  lastRelayObserverLagOtelAt: Map<string, number>
  lastBoardGapKey: string
  /** Holds released before ClaimResult; ticks still showing the old pose are ignored. */
  unconfirmedHolds: Map<bigint, { before: Placement[]; releasedAt: number }>
  resetDragSender: () => void
  session: GameSyncSession
  worldStreamStaleMs: (now: number) => boolean
  maybeRequestResync: (now: number, reason: string) => void
  relayBoardApply: () => RelayBoardApplyContext | undefined
  absorbAuthoritativeBoard: (
    snapshot: BoardSnapshotJson,
    cols: number,
    template: readonly Placement[],
    source?: 'welcome' | 'merge' | 'event',
  ) => void
  skipHeldIds: () => Set<string>
  applyBoard: (placements: Placement[]) => void
}

export function createWorldRun(deps: WorldRunDeps): WorldRun {
  const localSyncPreference = readLocalWorldSyncProfile()
  return {
    ...deps,
    localSyncPreference,
    remoteSync: createRemoteSyncDriver(localSyncPreference),
    closed: false,
    welcomeBoardApplied: false,
    lastAppliedWorldTickId: -1n,
    lastPoseTickId: -1n,
    motionOnDatagram: false,
    posePkt: new Map(),
    packetRepair: null,
    lastAppliedBoardRev: -1n,
    lastWorldFreshAtMs: 0,
    lastLiveWorldAtMs: 0,
    worldSessionStartedAtMs: performance.now(),
    publishedLinkStallSeconds: null,
    lastResyncRequestAtMs: 0,
    lastVoteServerSeq: -1n,
    lastReleaseVoteServerSeq: -1n,
    lastFixEdgeVoteServerSeq: -1n,
    edgeFixed: false,
    edgeGroup: null,
    untangleAnimating: false,
    untanglePaintFrom: null,
    untanglePaintAtMs: 0,
    lastReconnectAtMs: 0,
    reconnectInFlight: false,
    websocketFallbackReconnectStarted: false,
    lastParkingOtelAt: new Map(),
    lastPaintedPieceSample: new Map(),
    pieceRevByIndex: new Map(),
    relayBoardGuard: createRelayBoardGuard(),
    mergeGate: createMergeGate(),
    lastWireHoldDriftAt: new Map(),
    lastWireCursorJumpRejectAt: new Map(),
    relayWireMetaByPlayer: new Map(),
    lastRelayTickReceivedAtMs: 0,
    lastRelayLagAtTick: new Map(),
    lastRemoteCursorOtelAt: new Map(),
    lastRemotePieceOtelAt: new Map(),
    lastGlueBreakOtelAt: new Map(),
    lastCursorStuckOtelAt: new Map(),
    cursorStuckSample: new Map(),
    lastRelayUplinkOtelAt: { value: 0 },
    lastRelayObserverLagOtelAt: new Map(),
    lastBoardGapKey: '',
    unconfirmedHolds: new Map(),
    resetDragSender: () => {},
    session: null as unknown as GameSyncSession,
    worldStreamStaleMs: () => false,
    maybeRequestResync: () => {},
    relayBoardApply: () => undefined,
    absorbAuthoritativeBoard: () => {},
    skipHeldIds: () => new Set(),
    applyBoard: () => {},
  }
}
