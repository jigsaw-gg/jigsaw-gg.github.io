import type { CursorTarget } from './models.ts'

/** Max single-tick cursor jump while tracking (one-tick glitch). */
export const WIRE_TICK_CURSOR_JUMP_PX = 420
export const WIRE_TICK_CURSOR_JUMP_HOLDING_PX = 260

export type WireTickIngressReject = {
  playerId: string
  kind: 'cursor'
  jumpPx: number
  prevX: number
  prevY: number
  wireX: number
  wireY: number
}

/**
 * Drop one cursor sample that jumps farther than `maxJumpPx`.
 * The next sample replaces the baseline when it is still outside that gate,
 * so a real swipe is not pinned to the last accepted point. A one-tick spike
 * still falls away when the following sample returns inside the gate.
 */
export function acceptWireCursorSample(
  playerId: string,
  prev: CursorTarget | undefined,
  next: CursorTarget,
  maxJumpPx: number,
): { wire: CursorTarget; rejected: WireTickIngressReject | null } {
  const accepted = withoutPendingJump(next)
  if (next.hide || !prev || prev.hide) {
    return { wire: accepted, rejected: null }
  }
  const jumpPx = Math.hypot(next.x - prev.x, next.y - prev.y)
  if (jumpPx <= maxJumpPx || prev.pendingJump) {
    return { wire: accepted, rejected: null }
  }
  return {
    wire: {
      ...prev,
      pendingJump: { x: next.x, y: next.y },
    },
    rejected: {
      playerId,
      kind: 'cursor',
      jumpPx,
      prevX: prev.x,
      prevY: prev.y,
      wireX: next.x,
      wireY: next.y,
    },
  }
}

function withoutPendingJump(wire: CursorTarget): CursorTarget {
  if (!wire.pendingJump) return wire
  const rest = { ...wire }
  delete rest.pendingJump
  return rest
}
