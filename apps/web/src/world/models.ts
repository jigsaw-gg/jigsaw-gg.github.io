import type { Placement } from './placement/index.ts'

export interface RemoteCursor {
  id: string
  name: string
  color: string
  x: number
  y: number
}

export interface LocalDrag {
  anchorId: string
  group: string
  members: string[]
  signature: string
  sends: number
  claimId: bigint
  claimed: boolean
  /** Resting poses of the members when the hold began, for a denied claim. */
  before: Placement[]
}

export interface RemoteHeld {
  anchorId: string
  group: string
  members: string[]
  /** Grab offset applied to the painted cursor (world px). */
  offsetX: number
  offsetY: number
  /**
   * Offset was taken from a cursor and held sample at the same mover-clock
   * instant and stays fixed for the rest of this hold.
   */
  offsetLocked?: boolean
  /** Orientation of the held group (HeldGroup.rotation). */
  rotation: number
}

/** One presentation clock per remote player (cursor smoother targets). */
export type RemotePresentationPhase =
  | { kind: 'holding' }
  | {
      /**
       * Hold before the grab offset is known. The cursor stays on the wire;
       * the piece stays on the board until the offset locks.
       */
      kind: 'offset_pending'
      sinceMs: number
    }
  | {
      kind: 'approaching_grab'
      anchorId: string
      members: string[]
      offsetX: number
      offsetY: number
      /** Grab offset from wire; false until cursor is near held (not re-entry). */
      offsetReady: boolean
    }
  | {
      kind: 'settling'
      anchorId: string
      members: string[]
      offsetX: number
      offsetY: number
    }
  | { kind: 'tracking' }
  | {
      kind: 'parking'
      /** Midpoint between painted cursor and last authoritative wire pose. */
      parkX: number
      parkY: number
      wireX: number
      wireY: number
    }

export interface BuiltGeometry {
  key: string
  cols: number
  rows: number
  cellW: number
  cellH: number
  template: Placement[]
}

export interface SyncApi {
  reportPointer: (x: number, y: number) => void
  reportPointerGone: () => void
  reportDrag: (placements: Placement[], anchorId: string) => void
  /**
   * Report a quarter turn the board has already applied to its local
   * placements. Call it between reportDrag (which claims the group) and
   * reportDragEnd for the same hold. `anchorId` is the pivot piece.
   */
  reportRotate: (anchorId: string, quarterTurns: number) => void
  reportDragEnd: (placements: Placement[]) => void
  reportDragCancel: () => void
}

export type CursorTarget = {
  x: number
  y: number
  hide: boolean
  /** Relay: extrapolate between pose ticks using last wire kinematics. */
  vx?: number
  vy?: number
  ax?: number
  ay?: number
  wireAtMs?: number
  /**
   * Recent absolute cursor knots on the mover clock, oldest first.
   * Relay uses these to pair a held sample with the cursor at that time.
   */
  samples?: readonly { x: number; y: number; t: number }[]
  /**
   * Last cursor sample dropped as a one-tick jump. The next sample that is
   * still outside the jump gate replaces the baseline; a sample that returns
   * inside the gate clears this.
   */
  pendingJump?: { x: number; y: number }
}
