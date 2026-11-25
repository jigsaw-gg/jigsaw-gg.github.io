import type { CursorTarget } from './models.ts'

/** Max single-tick cursor jump while tracking (glitch reorder). */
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

export function acceptWireCursorSample(
  playerId: string,
  prev: CursorTarget | undefined,
  next: CursorTarget,
  maxJumpPx: number,
): { wire: CursorTarget; rejected: WireTickIngressReject | null } {
  if (next.hide || !prev || prev.hide) {
    return { wire: next, rejected: null }
  }
  const jumpPx = Math.hypot(next.x - prev.x, next.y - prev.y)
  if (jumpPx <= maxJumpPx) {
    return { wire: next, rejected: null }
  }
  return {
    wire: prev,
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
