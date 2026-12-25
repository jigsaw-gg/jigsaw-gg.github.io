import type { MotionPacket } from '../motion/sender.ts'
import type { MousePathSmoother } from '../mousePathSmoother/smoother.ts'
import type { Placement } from '../placement/types.ts'
import type {
  CursorTarget,
  RemoteHeld,
  RemotePresentationPhase,
} from '../models.ts'

export type TickPlayerPose = {
  playerId: string
  cursor: MotionPacket | null
  held: MotionPacket | null
  /** Mover sample clock for the cursor knot (`MotionSample.client_time_ms`). */
  cursorClientTimeMs?: number
  /** Mover sample clock for the held knot (`MotionSample.client_time_ms`). */
  heldClientTimeMs?: number
  heldMemberIndices: readonly number[]
  heldAnchorPieceIndex: number
  heldGroupId: number
  cursorMotionStale?: boolean
  heldMotionStale?: boolean
}

export type TickHolding = {
  playerId: string
  memberPieceIndices: readonly number[]
  anchorPieceIndex: number
  groupId: number
  rotation: number
}

export type WireCursorReject = {
  playerId: string
  phase: RemotePresentationPhase['kind']
  jumpPx: number
  paintedX: number
  paintedY: number
  wireX: number
  wireY: number
  /** Smoothing was reset onto the accepted wire. */
  resync?: boolean
}

export type RemoteTickInput = {
  localPlayerId: string
  cols: number
  rows: number
  resting: readonly Placement[]
  players: readonly TickPlayerPose[]
  holdings: readonly TickHolding[]
  prevCursors: ReadonlyMap<string, CursorTarget>
  /**
   * Cursor map after this tick's ingest, including the knot just accepted.
   * Held pairing reads `samples` from here. Falls back to `prevCursors`.
   */
  liveCursors?: ReadonlyMap<string, CursorTarget>
  prevHeld: ReadonlyMap<string, RemoteHeld>
  cursorSmooth: Map<string, MousePathSmoother>
  presentation: Map<string, RemotePresentationPhase>
  presentationDelayMs: number
  nowMs?: number
  /** False on a WebTransport board tick: cursors arrive as datagrams. */
  feedCursors?: boolean
  sessionId?: string
}
