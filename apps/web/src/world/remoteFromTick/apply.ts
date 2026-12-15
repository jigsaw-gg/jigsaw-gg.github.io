import type { CursorTarget, RemoteHeld } from '../models.ts'
import type { WireTickIngressReject } from '../wireIngress.ts'
import { driveCursorSmoothers, ingestWireCursors } from './cursors.ts'
import { syncRemoteHeld } from './held.ts'
import type { RemoteTickInput, WireCursorReject } from './types.ts'

/**
 * Update remote cursor/held maps from already-decoded tick poses.
 * Callers decode proto MotionSample → MotionPacket before invoking.
 * Apply tick board to resting before calling so release landing targets are correct.
 */
export function applyRemoteTickMaps(input: RemoteTickInput): {
  nextCursors: Map<string, CursorTarget>
  nextHeld: Map<string, RemoteHeld>
  rejectedWireCursors: WireCursorReject[]
  rejectedWireIngress: WireTickIngressReject[]
} {
  const rejectedWireCursors: WireCursorReject[] = []
  const rejectedWireIngress: WireTickIngressReject[] = []
  const now = input.nowMs ?? performance.now()
  const nextCursors = ingestWireCursors(input, rejectedWireIngress)
  const nextHeld = syncRemoteHeld({ ...input, liveCursors: nextCursors })
  if (input.feedCursors === false) {
    return { nextCursors, nextHeld, rejectedWireCursors, rejectedWireIngress }
  }
  driveCursorSmoothers(input, nextCursors, nextHeld, now, rejectedWireCursors)
  return { nextCursors, nextHeld, rejectedWireCursors, rejectedWireIngress }
}
