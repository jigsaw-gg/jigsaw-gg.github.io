/**
 * The receiver draws a cubic Hermite spline through the knots, which passes
 * through every knot and changes acceleration smoothly along the segment.
 * Past the newest knot it integrates the same acceleration, until an anchor
 * freezes the point.
 */

import { dequantize, type MotionPacket } from './sender.ts'

const FLAG_ANCHOR = 1
const FLAG_ABS = 2
const FLAG_HIDE = 4

export function encodeMotion(packet: MotionPacket): number[] {
  let flags = 0
  if (packet.anchor) flags |= FLAG_ANCHOR
  if (packet.abs) flags |= FLAG_ABS
  if (packet.hide) flags |= FLAG_HIDE
  if (packet.hide) return [flags]
  if (packet.anchor) return [flags, packet.x, packet.y, packet.dt]
  return [
    flags,
    packet.x,
    packet.y,
    packet.dt,
    packet.vx,
    packet.vy,
    packet.ax,
    packet.ay,
  ]
}

export function decodeMotion(data: unknown): MotionPacket | null {
  if (!Array.isArray(data) || data.some((item) => !isInt(item))) return null
  const flags = data[0] ?? 0
  const anchor = (flags & FLAG_ANCHOR) !== 0
  const abs = anchor || (flags & FLAG_ABS) !== 0
  const hide = (flags & FLAG_HIDE) !== 0
  if (hide) {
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
  if (anchor) {
    if (data.length < 4) return null
    return {
      hide: false,
      anchor: true,
      abs: true,
      x: data[1] ?? 0,
      y: data[2] ?? 0,
      dt: data[3] ?? 0,
      vx: 0,
      vy: 0,
      ax: 0,
      ay: 0,
    }
  }
  if (data.length < 8) return null
  return {
    hide: false,
    anchor: false,
    abs,
    x: data[1] ?? 0,
    y: data[2] ?? 0,
    dt: data[3] ?? 0,
    vx: data[4] ?? 0,
    vy: data[5] ?? 0,
    ax: data[6] ?? 0,
    ay: data[7] ?? 0,
  }
}

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value)
}

interface Knot {
  x: number
  y: number
  t: number
  vx: number
  vy: number
  ax: number
  ay: number
  anchor: boolean
}

/** Cap relay observer extrapolation past the last wire sample (ms). */
export const RELAY_WIRE_EXTRAPOLATE_MAX_MS = 280

export function extrapolateRelayWireCursor(
  wire: {
    x: number
    y: number
    vx?: number
    vy?: number
    ax?: number
    ay?: number
    wireAtMs?: number
  },
  nowMs: number,
  extrapolateMaxMs: number = RELAY_WIRE_EXTRAPOLATE_MAX_MS,
): { x: number; y: number } {
  const baseMs = wire.wireAtMs ?? nowMs
  const cap = Math.max(RELAY_WIRE_EXTRAPOLATE_MAX_MS, extrapolateMaxMs)
  const elapsedMs = Math.min(cap, Math.max(0, nowMs - baseMs))
  const elapsed = elapsedMs / 1000
  const vx = wire.vx ?? 0
  const vy = wire.vy ?? 0
  const ax = wire.ax ?? 0
  const ay = wire.ay ?? 0
  return {
    x: wire.x + vx * elapsed + 0.5 * ax * elapsed * elapsed,
    y: wire.y + vy * elapsed + 0.5 * ay * elapsed * elapsed,
  }
}

const RENDER_LAG_MS = 45
const EXTRAPOLATE_MS = 200
const MAX_KNOTS = 12

export class MotionTrack {
  private knots: Knot[] = []
  private absX = 0
  private absY = 0
  private hasAbs = false
  hidden = false

  reset(): void {
    this.knots = []
    this.hasAbs = false
    this.hidden = false
  }

  push(packet: MotionPacket, now: number): void {
    if (packet.hide) {
      this.hidden = true
      this.knots = []
      this.hasAbs = false
      return
    }
    if (!packet.abs && !this.hasAbs) return
    this.hidden = false
    const x = packet.abs
      ? dequantize(packet.x)
      : this.absX + dequantize(packet.x)
    const y = packet.abs
      ? dequantize(packet.y)
      : this.absY + dequantize(packet.y)
    this.absX = x
    this.absY = y
    this.hasAbs = true
    const prev = this.knots[this.knots.length - 1]
    if (prev) {
      const dt = Math.max(1, packet.dt)
      const shift = now - dt - prev.t
      for (const knot of this.knots) knot.t += shift
    }
    this.knots.push({
      x,
      y,
      t: now,
      vx: dequantize(packet.vx),
      vy: dequantize(packet.vy),
      ax: dequantize(packet.ax),
      ay: dequantize(packet.ay),
      anchor: packet.anchor,
    })
    if (this.knots.length > MAX_KNOTS) this.knots.shift()
  }

  sample(now: number): { x: number; y: number } | null {
    if (this.hidden || this.knots.length === 0) return null
    const renderT = now - RENDER_LAG_MS
    const first = this.knots[0]
    if (!first) return null
    if (renderT <= first.t) return { x: first.x, y: first.y }
    let index = 0
    for (let i = 0; i < this.knots.length; i += 1) {
      const knot = this.knots[i]
      if (knot && knot.t <= renderT) index = i
    }
    const left = this.knots[index]
    const right = this.knots[index + 1]
    if (!left) return null
    if (right) {
      const span = Math.max(1, right.t - left.t)
      const u = Math.min(1, Math.max(0, (renderT - left.t) / span))
      return {
        x: hermite(left.x, left.vx / 1000, right.x, right.vx / 1000, span, u),
        y: hermite(left.y, left.vy / 1000, right.y, right.vy / 1000, span, u),
      }
    }
    if (left.anchor) return { x: left.x, y: left.y }
    const elapsed =
      Math.min(Math.max(0, renderT - left.t), EXTRAPOLATE_MS) / 1000
    return {
      x: left.x + left.vx * elapsed + 0.5 * left.ax * elapsed * elapsed,
      y: left.y + left.vy * elapsed + 0.5 * left.ay * elapsed * elapsed,
    }
  }
}

/** Cubic Hermite. `v0` and `v1` are in position units per millisecond. */
export function hermite(
  p0: number,
  v0: number,
  p1: number,
  v1: number,
  span: number,
  u: number,
): number {
  const u2 = u * u
  const u3 = u2 * u
  const h00 = 2 * u3 - 3 * u2 + 1
  const h10 = u3 - 2 * u2 + u
  const h01 = -2 * u3 + 3 * u2
  const h11 = u3 - u2
  return h00 * p0 + h10 * span * v0 + h01 * p1 + h11 * span * v1
}
