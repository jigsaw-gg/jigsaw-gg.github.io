/**
 * Move each piece's sampled halo away from the picture colors.
 *
 * The shift is a static OKLab vector from the game seed and piece index, long
 * enough that a white edge becomes a distinct cloth color instead of a hint.
 */

import { mixSeed, mulberry32 } from '../../../jigsaw/index.ts'
import type { AdaptivePieceHaloJson } from '../../../play/index.ts'

const SHIFT_SALT = 0xa11ce
const MIN_DISTANCE = 0.28

type Lab = { L: number; a: number; b: number }

export function shiftPieceHalo(
  piece: AdaptivePieceHaloJson,
  cols: number,
  seed: number,
): Uint8ClampedArray {
  const index = piece.row * cols + piece.col
  const rng = mulberry32(mixSeed(seed >>> 0, SHIFT_SALT + index * 1_009))
  const hue = rng() * Math.PI * 2
  const chroma = 0.11 + rng() * 0.05
  const mean = meanLab(piece.rgba)
  const targetL = mean.L >= 0.55 ? 0.32 + rng() * 0.08 : 0.78 + rng() * 0.08
  const identity: Lab = {
    L: targetL,
    a: Math.cos(hue) * chroma,
    b: Math.sin(hue) * chroma,
  }
  const out = new Uint8ClampedArray(piece.rgba.length)
  for (let i = 0; i < piece.rgba.length; i += 4) {
    const alpha = piece.rgba[i + 3] ?? 0
    out[i + 3] = alpha
    if (alpha === 0) continue
    const sample = srgbToLab(
      piece.rgba[i] ?? 0,
      piece.rgba[i + 1] ?? 0,
      piece.rgba[i + 2] ?? 0,
    )
    const shifted = remap(sample, mean, identity)
    const rgb = labToSrgb(shifted)
    out[i] = rgb.r
    out[i + 1] = rgb.g
    out[i + 2] = rgb.b
  }
  return out
}

function remap(sample: Lab, mean: Lab, identity: Lab): Lab {
  const local = {
    L: sample.L - mean.L,
    a: sample.a - mean.a,
    b: sample.b - mean.b,
  }
  let next: Lab = {
    L: clamp(identity.L + local.L * 0.45, 0.12, 0.92),
    a: identity.a + local.a * 0.35,
    b: identity.b + local.b * 0.35,
  }
  if (distance(next, sample) < MIN_DISTANCE) {
    const away = {
      L: next.L - sample.L,
      a: next.a - sample.a,
      b: next.b - sample.b,
    }
    const len = Math.hypot(away.L, away.a, away.b) || 1
    const push = MIN_DISTANCE / len
    next = {
      L: clamp(sample.L + away.L * push, 0.12, 0.92),
      a: sample.a + away.a * push,
      b: sample.b + away.b * push,
    }
  }
  return next
}

function meanLab(rgba: Uint8ClampedArray): Lab {
  let L = 0
  let a = 0
  let b = 0
  let w = 0
  for (let i = 0; i < rgba.length; i += 4) {
    const alpha = (rgba[i + 3] ?? 0) / 255
    if (alpha < 0.05) continue
    const lab = srgbToLab(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0)
    L += lab.L * alpha
    a += lab.a * alpha
    b += lab.b * alpha
    w += alpha
  }
  if (w <= 0) return { L: 0.5, a: 0, b: 0 }
  return { L: L / w, a: a / w, b: b / w }
}

function distance(left: Lab, right: Lab): number {
  return Math.hypot(left.L - right.L, left.a - right.a, left.b - right.b)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function srgbToLab(r: number, g: number, b: number): Lab {
  return linearSrgbToOklab(
    srgbChannelToLinear(r),
    srgbChannelToLinear(g),
    srgbChannelToLinear(b),
  )
}

function labToSrgb(lab: Lab): { r: number; g: number; b: number } {
  const linear = oklabToLinearSrgb(lab.L, lab.a, lab.b)
  return {
    r: linearToSrgbByte(linear.r),
    g: linearToSrgbByte(linear.g),
    b: linearToSrgbByte(linear.b),
  }
}

const SRGB_TO_LINEAR = new Float32Array(256)
const LINEAR_TO_SRGB = new Uint8Array(4096)
for (let i = 0; i < 256; i += 1) {
  const channel = i / 255
  SRGB_TO_LINEAR[i] =
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}
for (let i = 0; i < 4096; i += 1) {
  const channel = i / 4095
  const srgb =
    channel <= 0.0031308
      ? 12.92 * channel
      : 1.055 * channel ** (1 / 2.4) - 0.055
  LINEAR_TO_SRGB[i] = Math.round(Math.min(1, Math.max(0, srgb)) * 255)
}

function srgbChannelToLinear(channel: number): number {
  return SRGB_TO_LINEAR[channel] ?? 0
}

function linearToSrgbByte(channel: number): number {
  const c = Math.min(1, Math.max(0, channel))
  return LINEAR_TO_SRGB[Math.round(c * 4095)] ?? 0
}

function linearSrgbToOklab(r: number, g: number, b: number): Lab {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  }
}

function oklabToLinearSrgb(
  L: number,
  a: number,
  b: number,
): { r: number; g: number; b: number } {
  const l = L + 0.3963377774 * a + 0.2158037573 * b
  const m = L - 0.1055613458 * a - 0.0638541728 * b
  const s = L - 0.0894841775 * a - 1.291485548 * b
  const l3 = l * l * l
  const m3 = m * m * m
  const s3 = s * s * s
  return {
    r: 4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
    g: -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
    b: -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
  }
}
