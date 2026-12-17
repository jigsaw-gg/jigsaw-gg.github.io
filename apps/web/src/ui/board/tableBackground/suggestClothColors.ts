/**
 * Extra solid cloths for one picture.
 *
 * Candidates live in OKLCH (perceptual lightness / chroma / hue). Chroma is
 * reduced until the color fits Display P3, then the six winners are the ones
 * that maximize the minimum OKLab distance from the picture, from the main
 * contrast cloth, and from each other.
 */

export const SUGGESTED_EXTRA_COUNT = 6

type Lab = { L: number; a: number; b: number }

type Candidate = {
  css: string
  lab: Lab
  hue: number
  chroma: number
}

const MIN_SEPARATION = 0.045

export function suggestClothColors(
  sampledHex: string,
  contrastHex: string,
): string[] {
  const sample = hexToOklab(sampledHex)
  const contrast = hexToOklab(contrastHex)
  if (!sample || !contrast) return []

  const candidates = clothCandidates(sample.L, contrast.L)
  const selected: Lab[] = [contrast]
  const picked: Candidate[] = []
  const used = new Set<string>()

  for (let index = 0; index < SUGGESTED_EXTRA_COUNT; index += 1) {
    let best: Candidate | null = null
    let bestScore = MIN_SEPARATION
    for (const candidate of candidates) {
      if (used.has(candidate.css)) continue
      let score = distance(candidate.lab, sample)
      for (const chosen of selected) {
        score = Math.min(score, distance(candidate.lab, chosen))
      }
      if (score > bestScore) {
        bestScore = score
        best = candidate
      }
    }
    if (!best) break
    used.add(best.css)
    selected.push(best.lab)
    picked.push(best)
  }

  picked.sort((left, right) => {
    const leftNeutral = left.chroma < 0.012 ? 0 : 1
    const rightNeutral = right.chroma < 0.012 ? 0 : 1
    return (
      leftNeutral - rightNeutral ||
      left.hue - right.hue ||
      left.lab.L - right.lab.L
    )
  })
  return picked.map((candidate) => candidate.css)
}

function clothCandidates(sampleL: number, contrastL: number): Candidate[] {
  const lights = clothLightnesses(sampleL, contrastL)
  const chromas = [0, 0.035, 0.07, 0.105, 0.14]
  const seen = new Set<string>()
  const candidates: Candidate[] = []
  for (const L of lights) {
    for (const chroma of chromas) {
      const steps = chroma < 0.005 ? 1 : 24
      for (let step = 0; step < steps; step += 1) {
        const hue = chroma < 0.005 ? 0 : (step * 360) / steps
        const candidate = mapToDisplayP3(L, chroma, hue)
        if (!candidate || seen.has(candidate.css)) continue
        seen.add(candidate.css)
        candidates.push(candidate)
      }
    }
  }
  return candidates
}

/** Lightnesses on the side of OKLab L opposite the picture, plus the contrast cloth. */
function clothLightnesses(sampleL: number, contrastL: number): number[] {
  const band =
    sampleL > 0.4 && sampleL < 0.6
      ? [0.18, 0.3, 0.74, 0.88]
      : sampleL >= 0.5
        ? [0.18, 0.26, 0.34, 0.42]
        : [0.66, 0.74, 0.82, 0.9]
  const lights = new Set(band)
  if (Math.abs(contrastL - sampleL) >= 0.18) {
    lights.add(Math.round(clamp(contrastL, 0.16, 0.92) * 1000) / 1000)
  }
  return [...lights]
}

function mapToDisplayP3(
  L: number,
  chroma: number,
  hue: number,
): Candidate | null {
  let fitted = chroma
  if (!inDisplayP3(L, fitted, hue)) {
    let lo = 0
    let hi = chroma
    for (let step = 0; step < 18; step += 1) {
      const mid = (lo + hi) / 2
      if (inDisplayP3(L, mid, hue)) lo = mid
      else hi = mid
    }
    fitted = lo
  }
  if (!inDisplayP3(L, fitted, hue)) return null
  const css = formatOklch(L, fitted, hue)
  const lab = oklchToLab(L, fitted, hue)
  return { css, lab, hue: fitted < 0.0005 ? 0 : hue, chroma: fitted }
}

function inDisplayP3(L: number, chroma: number, hue: number): boolean {
  const { a, b } = oklchToAb(chroma, hue)
  const linear = oklabToLinearSrgb(L, a, b)
  if (![linear.r, linear.g, linear.b].every(Number.isFinite)) return false
  const p3 = linearSrgbToLinearP3(linear.r, linear.g, linear.b)
  const eps = 1e-4
  return [p3.r, p3.g, p3.b].every(
    (channel) => channel >= -eps && channel <= 1 + eps,
  )
}

function formatOklch(L: number, chroma: number, hue: number): string {
  const safeChroma = Math.max(0, chroma)
  let degrees = safeChroma < 0.0005 ? 0 : ((hue % 360) + 360) % 360
  degrees = Math.round(degrees * 10) / 10
  if (degrees >= 360) degrees = 0
  return `oklch(${L.toFixed(3)} ${safeChroma.toFixed(3)} ${degrees.toFixed(1)})`
}

function distance(left: Lab, right: Lab): number {
  return Math.hypot(left.L - right.L, left.a - right.a, left.b - right.b)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function hexToOklab(hex: string): Lab | null {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex.trim())
  if (!match) return null
  const value = Number.parseInt(match[1], 16)
  return linearSrgbToOklab(
    srgbChannelToLinear(((value >> 16) & 255) / 255),
    srgbChannelToLinear(((value >> 8) & 255) / 255),
    srgbChannelToLinear((value & 255) / 255),
  )
}

function srgbChannelToLinear(channel: number): number {
  return channel <= 0.04045
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4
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

/** Display P3 linear from linear sRGB, via XYZ D65 (CSS Color 4). */
function linearSrgbToLinearP3(
  r: number,
  g: number,
  b: number,
): { r: number; g: number; b: number } {
  const x =
    0.41239079926595934 * r + 0.357584339383878 * g + 0.1804807884018343 * b
  const y =
    0.21263900587151027 * r + 0.715168678767756 * g + 0.07219231536073371 * b
  const z =
    0.01933081871559182 * r + 0.11919477979462598 * g + 0.9505321522496607 * b
  return {
    r: 2.493496911941425 * x - 0.9313836179191237 * y - 0.4027107844507168 * z,
    g:
      -0.8294889695615747 * x + 1.762664060318346 * y + 0.02362468584194358 * z,
    b:
      0.03584583024378436 * x -
      0.07617238926804176 * y +
      0.9568845240076871 * z,
  }
}

function oklchToAb(chroma: number, hue: number): { a: number; b: number } {
  const radians = (hue * Math.PI) / 180
  return { a: chroma * Math.cos(radians), b: chroma * Math.sin(radians) }
}

function oklchToLab(L: number, chroma: number, hue: number): Lab {
  const { a, b } = oklchToAb(chroma, hue)
  return { L, a, b }
}
