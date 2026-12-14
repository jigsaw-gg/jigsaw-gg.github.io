/**
 * Pointer and piece motion share one kinematic compressor.
 *
 * The sender keeps the last knot's position, velocity, and acceleration.
 * Samples that still lie on that constant-acceleration curve are dropped,
 * so small wobble becomes the curve instead of a packet. Knots that must
 * be exact (the pointer stopped, a drag ended) are anchors: zero velocity
 * and a position the receiver is required to hit.
 */

export const MOTION_Q = 32

const STOP_SPEED_PX_S = 12
const ACCEL_LIMIT = 80_000

export interface Sample {
  x: number
  y: number
  t: number
}

export interface MotionPacket {
  hide: boolean
  anchor: boolean
  abs: boolean
  x: number
  y: number
  dt: number
  vx: number
  vy: number
  ax: number
  ay: number
  /**
   * Mover `performance.now()` when this knot was sampled.
   * `packetToSample` copies it to `MotionSample.client_time_ms`.
   */
  sampleTimeMs?: number
}

export interface MotionSenderOptions {
  tolerancePx: number
  minGapMs: number
  maxGapMs: number
  /** 0 sends absolute coordinates on every knot. */
  absoluteEveryMs: number
}

interface Basis {
  x: number
  y: number
  t: number
  vx: number
  vy: number
  ax: number
  ay: number
  qx: number
  qy: number
}

export function quantize(px: number): number {
  return Math.round(px * MOTION_Q)
}

export function dequantize(quanta: number): number {
  return quanta / MOTION_Q
}

export class MotionSender {
  private readonly options: MotionSenderOptions
  private basis: Basis | null = null
  private lastSample: Sample | null = null
  private vx = 0
  private vy = 0
  private ax = 0
  private ay = 0
  private stopped = true
  private lastAbsoluteAt = Number.NEGATIVE_INFINITY

  constructor(options: MotionSenderOptions) {
    this.options = options
  }

  reset(): void {
    this.basis = null
    this.lastSample = null
    this.vx = 0
    this.vy = 0
    this.ax = 0
    this.ay = 0
    this.stopped = true
    this.lastAbsoluteAt = Number.NEGATIVE_INFINITY
  }

  observe(sample: Sample, force = false): MotionPacket | null {
    const prev = this.lastSample
    this.lastSample = sample
    if (!prev) {
      this.stopped = false
      return this.emit(sample, false)
    }
    const dtMs = sample.t - prev.t
    if (dtMs > 0 && dtMs < 250) {
      const dt = dtMs / 1000
      const instVx = (sample.x - prev.x) / dt
      const instVy = (sample.y - prev.y) / dt
      const instAx = (instVx - this.vx) / dt
      const instAy = (instVy - this.vy) / dt
      this.vx += (instVx - this.vx) * 0.45
      this.vy += (instVy - this.vy) * 0.45
      this.ax += (clampAccel(instAx) - this.ax) * 0.35
      this.ay += (clampAccel(instAy) - this.ay) * 0.35
    }
    if (Math.hypot(this.vx, this.vy) >= STOP_SPEED_PX_S) this.stopped = false
    if (!this.basis) return this.emit(sample, false)

    const elapsed = sample.t - this.basis.t
    const predicted = integrate(this.basis, elapsed)
    const error = Math.hypot(sample.x - predicted.x, sample.y - predicted.y)
    const due = elapsed >= this.options.maxGapMs
    const tooSoon = elapsed < this.options.minGapMs
    if (!force && error <= this.options.tolerancePx && !due) return null
    if (!force && tooSoon && error < this.options.tolerancePx * 8) return null
    return this.emit(sample, false)
  }

  /** Exact position, then hold. Repeated calls with the same point do nothing. */
  flushAnchor(): MotionPacket | null {
    const sample = this.lastSample
    if (!sample) return null
    const qx = quantize(sample.x)
    const qy = quantize(sample.y)
    if (
      this.stopped &&
      this.basis &&
      this.basis.qx === qx &&
      this.basis.qy === qy &&
      this.basis.vx === 0 &&
      this.basis.vy === 0
    ) {
      return null
    }
    this.vx = 0
    this.vy = 0
    this.ax = 0
    this.ay = 0
    this.stopped = true
    return this.emit(sample, true)
  }

  conceal(): MotionPacket {
    this.reset()
    return {
      hide: true,
      anchor: false,
      abs: true,
      x: 0,
      y: 0,
      dt: 0,
      vx: 0,
      vy: 0,
      ax: 0,
      ay: 0,
    }
  }

  private emit(sample: Sample, anchor: boolean): MotionPacket {
    const qx = quantize(sample.x)
    const qy = quantize(sample.y)
    const prior = this.basis
    const elapsed = prior ? Math.max(0, Math.round(sample.t - prior.t)) : 0
    const absolute =
      anchor ||
      !prior ||
      this.options.absoluteEveryMs <= 0 ||
      sample.t - this.lastAbsoluteAt >= this.options.absoluteEveryMs
    const qvx = anchor ? 0 : quantize(this.vx)
    const qvy = anchor ? 0 : quantize(this.vy)
    const qax = anchor ? 0 : quantize(this.ax)
    const qay = anchor ? 0 : quantize(this.ay)
    const packet: MotionPacket = {
      hide: false,
      anchor,
      abs: absolute,
      x: absolute || !prior ? qx : qx - prior.qx,
      y: absolute || !prior ? qy : qy - prior.qy,
      dt: elapsed,
      vx: qvx,
      vy: qvy,
      ax: qax,
      ay: qay,
      sampleTimeMs: Math.max(0, Math.round(sample.t)),
    }
    this.basis = {
      x: qx / MOTION_Q,
      y: qy / MOTION_Q,
      t: sample.t,
      vx: qvx / MOTION_Q,
      vy: qvy / MOTION_Q,
      ax: qax / MOTION_Q,
      ay: qay / MOTION_Q,
      qx,
      qy,
    }
    if (absolute) this.lastAbsoluteAt = sample.t
    return packet
  }
}

function clampAccel(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(ACCEL_LIMIT, Math.max(-ACCEL_LIMIT, value))
}

function integrate(basis: Basis, elapsedMs: number): { x: number; y: number } {
  const dt = elapsedMs / 1000
  return {
    x: basis.x + basis.vx * dt + 0.5 * basis.ax * dt * dt,
    y: basis.y + basis.vy * dt + 0.5 * basis.ay * dt * dt,
  }
}
