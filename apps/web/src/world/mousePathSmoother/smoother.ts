/**
 * Presentation-only path for remote held pieces / cursors.
 *
 * Server ticks are ~10 Hz absolute poses. We intentionally render
 * `renderDelayMs` behind the newest sample and chase that delayed pose —
 * a small lie that absorbs network jitter so a remote stop does not need
 * hard catch-up / projection to "now".
 *
 * No velocity extrapolation past the newest knot: once the delayed clock
 * reaches the last sample, the target holds still.
 * Not authoritative — resting board + release still come from the server.
 */

import { integrateStep, type SmootherPose } from './steer.ts'

export type MousePathSmootherOptions = {
  /**
   * How far behind the latest tick to paint (ms). 100–300 keeps motion
   * realistic while cutting stop/turn glitches.
   */
  renderDelayMs: number
  /** Soft cruise when nearly caught up (px/s). */
  cruiseSpeed: number
  /** Hard ceiling (px/s). */
  maxSpeed: number
  /** Close remaining gap to the delayed pose in about this many seconds. */
  catchUpSec: number
  accel: number
  brake: number
  /** Stronger accel when far behind the delayed pose. */
  catchUpAccel: number
  /** Reject bursty wire poses (glitch reorder) when jump exceeds this (px). */
  maxIngressJumpPx?: number
  /** Pair with `maxIngressJumpPx` — only reject when `now - last.t` is below this. */
  maxIngressJumpMs?: number
}

const DEFAULTS: MousePathSmootherOptions = {
  renderDelayMs: 180,
  cruiseSpeed: 1200,
  maxSpeed: 6_000,
  catchUpSec: 0.12,
  accel: 4800,
  brake: 9000,
  catchUpAccel: 16_000,
}

type TargetSample = { t: number; x: number; y: number }

const HISTORY_PAD_MS = 500
const MAX_HISTORY = 64

export class MousePathSmoother {
  private readonly options: MousePathSmootherOptions
  private readonly history: TargetSample[] = []
  private readonly pose: SmootherPose = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    tx: 0,
    ty: 0,
    brakingForTurn: false,
    targetSpeed: 0,
  }
  private hasPose = false
  private lastStepAt = 0

  constructor(options: Partial<MousePathSmootherOptions> = {}) {
    this.options = { ...DEFAULTS, ...options }
  }

  reset(): void {
    this.history.length = 0
    this.pose.x = 0
    this.pose.y = 0
    this.pose.vx = 0
    this.pose.vy = 0
    this.pose.tx = 0
    this.pose.ty = 0
    this.hasPose = false
    this.pose.brakingForTurn = false
    this.pose.targetSpeed = 0
    this.lastStepAt = 0
  }

  /**
   * Collapse history to the current painted pose so the next `setTarget` does
   * not replay through stale knots (e.g. after release settle).
   */
  commitPresentedPose(nowMs = performance.now()): void {
    if (!this.hasPose) return
    this.history.length = 0
    this.history.push({ t: nowMs, x: this.pose.x, y: this.pose.y })
    this.pose.tx = this.pose.x
    this.pose.ty = this.pose.y
    this.pose.vx = 0
    this.pose.vy = 0
    this.pose.brakingForTurn = false
    this.pose.targetSpeed = 0
    this.lastStepAt = nowMs
  }

  /** After sparse wire, align paint to the newest absolute target (no chase). */
  jumpToTarget(x: number, y: number, nowMs = performance.now()): void {
    this.history.length = 0
    this.history.push({ t: nowMs, x, y })
    this.pose.x = x
    this.pose.y = y
    this.pose.tx = x
    this.pose.ty = y
    this.pose.vx = 0
    this.pose.vy = 0
    this.hasPose = true
    this.pose.brakingForTurn = false
    this.pose.targetSpeed = 0
    this.lastStepAt = nowMs
  }

  /** Latest absolute world target from a Tick pose (buffered, not painted yet). */
  setTarget(x: number, y: number, nowMs = performance.now()): void {
    const last = this.history[this.history.length - 1]
    if (last && nowMs < last.t) return
    if (last && nowMs === last.t) {
      last.x = x
      last.y = y
    } else {
      const maxJump = this.options.maxIngressJumpPx
      const maxJumpMs = this.options.maxIngressJumpMs ?? 500
      if (
        last &&
        maxJump !== undefined &&
        maxJump > 0 &&
        nowMs - last.t < maxJumpMs &&
        Math.hypot(x - last.x, y - last.y) > maxJump
      ) {
        return
      }
      this.history.push({ t: nowMs, x, y })
    }
    const keepAfter = nowMs - this.options.renderDelayMs - HISTORY_PAD_MS
    while (this.history.length > 1 && (this.history[0]?.t ?? 0) < keepAfter) {
      this.history.shift()
    }
    while (this.history.length > MAX_HISTORY) this.history.shift()

    if (!this.hasPose) {
      this.pose.x = x
      this.pose.y = y
      this.pose.tx = x
      this.pose.ty = y
      this.pose.vx = 0
      this.pose.vy = 0
      this.hasPose = true
      this.pose.brakingForTurn = false
      this.pose.targetSpeed = 0
      this.lastStepAt = nowMs
    }
  }

  /**
   * Advance simulation toward the delayed history sample at `nowMs - delay`.
   * Pass the same clock used for `setTarget` (performance.now()).
   */
  step(
    dtSec: number,
    nowMs = performance.now(),
  ): { x: number; y: number } | null {
    if (!this.hasPose || this.history.length === 0) return null

    this.syncDelayedTarget(nowMs)

    const dt = Math.min(0.05, Math.max(0, dtSec))
    if (dt <= 0) return { x: this.pose.x, y: this.pose.y }
    return integrateStep(this.pose, this.options, dt)
  }

  paintedPose(): { x: number; y: number } | null {
    if (!this.hasPose) return null
    return { x: this.pose.x, y: this.pose.y }
  }

  /** Delayed pose currently being chased (for debug / OTEL). */
  delayedTarget(): { x: number; y: number } | null {
    if (!this.hasPose) return null
    return { x: this.pose.tx, y: this.pose.ty }
  }

  private syncDelayedTarget(nowMs: number): void {
    const renderT = nowMs - this.options.renderDelayMs
    const sampled = sampleHistory(this.history, renderT)
    if (!sampled) return

    if (this.lastStepAt > 0) {
      const dt = (nowMs - this.lastStepAt) / 1000
      if (dt > 0.001 && dt < 0.5) {
        const moved = Math.hypot(
          sampled.x - this.pose.tx,
          sampled.y - this.pose.ty,
        )
        this.pose.targetSpeed = moved < 0.75 ? 0 : moved / dt
      }
    }
    this.pose.tx = sampled.x
    this.pose.ty = sampled.y
    this.lastStepAt = nowMs
  }
}

/** Interpolate history at `renderT`. Never extrapolates past the newest sample. */
function sampleHistory(
  history: readonly TargetSample[],
  renderT: number,
): { x: number; y: number } | null {
  const first = history[0]
  if (!first) return null
  if (renderT <= first.t) return { x: first.x, y: first.y }

  const last = history[history.length - 1]
  if (!last) return null
  if (renderT >= last.t) return { x: last.x, y: last.y }

  for (let i = 0; i < history.length - 1; i += 1) {
    const a = history[i]
    const b = history[i + 1]
    if (!a || !b) continue
    if (renderT < a.t || renderT > b.t) continue
    const span = Math.max(1, b.t - a.t)
    const u = (renderT - a.t) / span
    return {
      x: a.x + (b.x - a.x) * u,
      y: a.y + (b.y - a.y) * u,
    }
  }
  return { x: last.x, y: last.y }
}
