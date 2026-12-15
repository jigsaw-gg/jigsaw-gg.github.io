import { event } from '../../otel/runtime.ts'
import { SESSION_ID_ATTR } from '../../otel/attrs.ts'
import type { CursorTarget, RemoteHeld } from '../models.ts'
import type { MotionPacket } from '../motion/index.ts'

/**
 * Temporary glue-fix check. Remove this file and `game_relay_pose_pair_diag`
 * after the next repro confirms the frozen offset.
 */
export const GLUE_DIAG_SESSION_MARKER = 'glue-match'

/** How the frozen grab offset was chosen. `wait` means the piece stays put. */
export type RelayPairMode = 'lerp' | 'rewind' | 'fallback' | 'locked' | 'wait'
const GLUE_DIAG_MARKER_ATTR = 'jigsaw_diagnostic_session_marker'
const OFFSET_DRIFT_MIN_PX = 8

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

/**
 * Records a relay cursor/held pair when the wire offset disagrees with the
 * offset actually applied, or when that applied offset is first locked.
 */
export function emitRelayPosePairDiag(input: {
  sessionId: string | undefined
  playerId: string
  anchorId: string
  prev: RemoteHeld | undefined
  prevCursor: CursorTarget | undefined
  cursor: MotionPacket
  held: MotionPacket
  cursorClientTimeMs: number | undefined
  heldClientTimeMs: number | undefined
  trustworthy: boolean
  appliedOffsetX: number
  appliedOffsetY: number
  offsetLocked: boolean
  offsetJustLocked: boolean
  pairMode: RelayPairMode
  syncProfile?: string
  /** Held sample clock minus the cursor clock used for the pair. 0 when lerped. */
  pairSkewMs: number | undefined
}): void {
  const prevOffsetX = input.prev?.offsetX ?? 0
  const prevOffsetY = input.prev?.offsetY ?? 0
  const wireOffsetX = input.held.x - input.cursor.x
  const wireOffsetY = input.held.y - input.cursor.y
  const wireOffsetDriftPx = Math.hypot(
    wireOffsetX - input.appliedOffsetX,
    wireOffsetY - input.appliedOffsetY,
  )
  const appliedChangedPx = Math.hypot(
    input.appliedOffsetX - prevOffsetX,
    input.appliedOffsetY - prevOffsetY,
  )
  if (
    !input.offsetJustLocked &&
    wireOffsetDriftPx < OFFSET_DRIFT_MIN_PX &&
    appliedChangedPx < OFFSET_DRIFT_MIN_PX
  ) {
    return
  }

  const cursorMovedPx = input.prevCursor
    ? Math.hypot(
        input.cursor.x - input.prevCursor.x,
        input.cursor.y - input.prevCursor.y,
      )
    : undefined
  const prevHeldX = (input.prevCursor?.x ?? input.cursor.x) + prevOffsetX
  const prevHeldY = (input.prevCursor?.y ?? input.cursor.y) + prevOffsetY
  const heldMovedPx = Math.hypot(
    input.held.x - prevHeldX,
    input.held.y - prevHeldY,
  )
  const skewMs =
    input.cursorClientTimeMs != null && input.heldClientTimeMs != null
      ? input.heldClientTimeMs - input.cursorClientTimeMs
      : undefined

  event('presentation', 'game_relay_pose_pair_diag', {
    [GLUE_DIAG_MARKER_ATTR]: GLUE_DIAG_SESSION_MARKER,
    syncProfile: input.syncProfile,
    ...(input.sessionId ? { [SESSION_ID_ATTR]: input.sessionId } : {}),
    remotePlayerId: input.playerId,
    pieceid: input.anchorId,
    trustworthy: input.trustworthy,
    offsetLocked: input.offsetLocked,
    offsetJustLocked: input.offsetJustLocked,
    cursorX: round1(input.cursor.x),
    cursorY: round1(input.cursor.y),
    cursorClientTimeMs: input.cursorClientTimeMs,
    cursorAbsolute: input.cursor.abs,
    heldX: round1(input.held.x),
    heldY: round1(input.held.y),
    heldClientTimeMs: input.heldClientTimeMs,
    heldAbsolute: input.held.abs,
    clientTimeSkewMs: skewMs,
    prevOffsetX: round1(prevOffsetX),
    prevOffsetY: round1(prevOffsetY),
    appliedOffsetX: round1(input.appliedOffsetX),
    appliedOffsetY: round1(input.appliedOffsetY),
    appliedChangedPx: round1(appliedChangedPx),
    wireOffsetX: round1(wireOffsetX),
    wireOffsetY: round1(wireOffsetY),
    wireOffsetDriftPx: round1(wireOffsetDriftPx),
    cursorMovedPx: cursorMovedPx != null ? round1(cursorMovedPx) : undefined,
    heldMovedPx: round1(heldMovedPx),
    pairMode: input.pairMode,
    pairSkewMs:
      input.pairSkewMs != null ? Math.round(input.pairSkewMs) : undefined,
  })
}
