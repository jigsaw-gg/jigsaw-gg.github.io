export interface LocalPoint {
  along: number
  lat: number
}

const DIP_STEPS = 210

interface DipShape {
  alphaIn: number
  alphaOut: number
  entryFrac: number
  exitFrac: number
  entryPower: number
  exitPower: number
  bowlShape: number
  bowlBias: number
  sharp: number
  floor: number
  ripple: number
  rippleFreq: number
  ripplePhase: number
}

// One border length, bent different ways. Curvature is positive while the
// razor turns toward the dip (slowly, then more tightly), negative for the
// single sweep around the bowl, then positive again on the way out. The
// second derivative — how that turn tightens and eases — is what changes
// a round knob into a pear or a thin deep one.
export function sampleDip(rng: () => number): DipShape {
  const roll = rng()
  let stretch: number
  let neck: number
  let bias: number
  let skew: number
  if (roll < 0.3) {
    stretch = rng() * 0.08
    neck = rng()
    bias = (rng() - 0.5) * 0.2
    skew = (rng() - 0.5) * 0.3
  } else if (roll < 0.55) {
    stretch = 0.84 + rng() * 0.16
    neck = 0
    bias = (rng() - 0.5) * 0.22
    skew = (rng() - 0.5) * 0.28
  } else if (roll < 0.76) {
    stretch = 0.36 + rng() * 0.24
    neck = rng() * 0.2
    bias = (rng() - 0.5) * 0.4
    skew = (rng() - 0.5) * 0.5
  } else {
    stretch = 0.58 + rng() * 0.22
    neck = 0
    bias = (rng() < 0.5 ? -1 : 1) * (0.5 + rng() * 0.35)
    skew = (rng() < 0.5 ? -1 : 1) * (0.3 + rng() * 0.35)
  }
  const ease = stretch * stretch * (3 - 2 * stretch)
  const alpha = lerp(2.42, 1.48, ease)
  const skewScale = 1 + skew * 0.14
  const roundBowl = -0.72 * neck
  return {
    alphaIn: alpha * skewScale,
    alphaOut: alpha / skewScale,
    entryFrac: clamp(lerp(0.105, 0.055, ease) * (1 - skew * 0.08), 0.048, 0.16),
    exitFrac: clamp(lerp(0.105, 0.055, ease) * (1 + skew * 0.08), 0.048, 0.16),
    entryPower: lerp(1.2, 1.55, ease),
    exitPower: lerp(1.2, 1.55, ease),
    bowlShape: lerp(roundBowl, 0.992, ease),
    bowlBias: bias,
    sharp: lerp(0.18, 0.058, ease),
    floor: lerp(neck > 0.3 ? 0.06 : 0.32, 0.001, ease),
    ripple: rng() * 0.35,
    rippleFreq: rng() < 0.65 ? 1 : 2,
    ripplePhase: rng() * Math.PI * 2,
  }
}

export function traceDip(shape: DipShape): LocalPoint[] {
  const sIn = shape.entryFrac
  const sOut = shape.exitFrac
  const sBowl = 1 - sIn - sOut
  const entryNorm = shape.entryPower + 1
  const exitNorm = shape.exitPower + 1
  const bowlSamples = 180
  const bowl: number[] = []
  let bowlIntegral = 0
  for (let index = 0; index < bowlSamples; index += 1) {
    const t = (index + 0.5) / bowlSamples
    let density = bowlDensity(t, shape)
    density *=
      1 +
      shape.ripple *
        Math.sin(Math.PI * 2 * shape.rippleFreq * t + shape.ripplePhase)
    density = Math.max(shape.floor * 0.35, density)
    bowl.push(density)
    bowlIntegral += density
  }
  bowlIntegral /= bowlSamples
  const bowlAngle = -(shape.alphaIn + shape.alphaOut)
  const points: LocalPoint[] = []
  let along = 0
  let lat = 0
  let theta = 0
  const ds = 1 / DIP_STEPS
  for (let index = 0; index <= DIP_STEPS; index += 1) {
    points.push({ along, lat })
    if (index === DIP_STEPS) break
    const s = (index + 0.5) * ds
    let kappa: number
    if (s < sIn) {
      kappa =
        ((shape.alphaIn * entryNorm) / sIn) *
        Math.pow(s / sIn, shape.entryPower)
    } else if (s < sIn + sBowl) {
      const t = (s - sIn) / sBowl
      const sample =
        bowl[Math.min(bowlSamples - 1, Math.floor(t * bowlSamples))] ?? 1
      kappa = (bowlAngle / sBowl) * (sample / bowlIntegral)
    } else {
      const t = (s - sIn - sBowl) / sOut
      kappa =
        ((shape.alphaOut * exitNorm) / sOut) * Math.pow(1 - t, shape.exitPower)
    }
    theta += kappa * ds
    along += Math.cos(theta) * ds
    lat += Math.sin(theta) * ds
  }
  scaleToArc(points, 1)
  return points
}

function bowlDensity(t: number, shape: DipShape): number {
  const center = clamp(0.5 + shape.bowlBias * 0.28, 0.18, 0.82)
  const peak = Math.exp(-((t - center) ** 2) / (2 * shape.sharp * shape.sharp))
  const endSpread = 2 * 0.09 * 0.09
  const ends =
    0.55 *
    (Math.exp(-(t * t) / endSpread) + Math.exp(-((t - 1) ** 2) / endSpread))
  const raw =
    shape.bowlShape >= 0
      ? 1 - shape.bowlShape + shape.bowlShape * peak
      : 1 + shape.bowlShape + -shape.bowlShape * ends
  return Math.max(shape.floor, raw)
}

export function scaleToArc(points: LocalPoint[], arc: number): void {
  let length = 0
  for (let index = 1; index < points.length; index += 1) {
    const prev = points[index - 1]
    const point = points[index]
    length += Math.hypot(point.along - prev.along, point.lat - prev.lat)
  }
  if (!(length > 1e-8)) return
  const scale = arc / length
  for (const point of points) {
    point.along *= scale
    point.lat *= scale
  }
}

export function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t
}

export function clamp(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, value))
}
