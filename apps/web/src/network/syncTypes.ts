import type {
  ClaimResult,
  GameEvent,
  MergeResult,
  MissingUpdates,
  PoseFanout,
  PoseSnapshot,
  PresenceUpdate,
  Tick,
  Welcome,
} from './gen/game_pb.ts'
import type { PlayTransport } from './playTransport.ts'

/** Wall + session clock when a Tick envelope arrived (world stream). */
export type TickWireMeta = {
  serverTimeMs: bigint
  sessionElapsedMs: bigint
  receivedAtMs: number
}

/** Arrival clock for a PoseFanout datagram. Session elapsed stays on the reliable stream. */
export type PoseDatagramWire = {
  serverTimeMs: bigint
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
export const HIDDEN_TICK_COALESCE_MIN_MS = 48

export type SyncHandlers = {
  onWelcome: (welcome: Welcome) => void
  onTick: (tick: Tick, wire?: TickWireMeta) => void
  onPoseSnapshot: (snapshot: PoseSnapshot) => void
  onPoseFanout: (fanout: PoseFanout, wire?: PoseDatagramWire) => void
  onMissingUpdates: (reply: MissingUpdates) => void
  onClaimResult: (result: ClaimResult) => void
  onMergeResult: (result: MergeResult) => void
  onPresence: (presence: PresenceUpdate) => void
  onGameEvent: (event: GameEvent) => void
  onHeartbeatAck: (rttMs: number) => void
  onClose: (reason: string) => void
}

export type SyncIo = {
  transport: PlayTransport | null
  seq: bigint
  closed: boolean
  heartbeatTimer: number
  pendingHeartbeat: { nonce: string; sentAt: number } | null
  lastTickDiagAtMs: number
  gameId: string
  playerId: string
  handlers: SyncHandlers
  coalesceHiddenTicks: boolean
  pendingTick: { tick: Tick; wire: TickWireMeta } | null
  coalescedSkip: number
  lastHiddenCoalesceApplyMs: number
}
