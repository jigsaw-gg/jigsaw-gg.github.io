import {
  clamp,
  sampleDip,
  scaleToArc,
  traceDip,
  type LocalPoint,
} from './dip.ts'

interface RazorEdge {
  depth: number
  points: LocalPoint[]
}

// Share of the shorter cell side given to every dip outline. Chosen so a
// round dip is about 1.7× the previous median knob, in both width and depth.
const DIP_BORDER = 0.954

export function razorCut(
  rng: () => number,
  length: number,
  cross: number,
): RazorEdge {
  if (!(length > 0) || !(cross > 0)) return flatEdge(Math.max(0, length))
  const sign = rng() < 0.5 ? -1 : 1
  const reach = Math.min(length, cross)
  const border = reach * DIP_BORDER
  const tab = traceDip(sampleDip(rng))
  rotateAboutCenter(tab, (rng() - 0.5) * 0.08)
  pinEnds(tab)
  scaleToArc(tab, border)
  const origin = tab[0]?.along ?? 0
  const tip = tab[tab.length - 1]?.along ?? border
  for (const point of tab) point.along -= origin
  const span = tip - origin
  if (!(span > 1e-3)) return flatEdge(length)

  let minAlong = Infinity
  let maxAlong = -Infinity
  for (const point of tab) {
    minAlong = Math.min(minAlong, point.along)
    maxAlong = Math.max(maxAlong, point.along)
  }
  const box = Math.max(1e-6, maxAlong - minAlong)
  const inset = Math.min(reach * 0.18, Math.max(0, (length - box) / 2))
  const slack = Math.max(0, length - box - 2 * inset)
  const play = slack * 0.4
  const start = inset - minAlong + (slack - play) / 2 + rng() * play
  const hand = handLine(rng, length, cross)
  const placed = seatTab(
    tab,
    start,
    span,
    latOn(hand, clamp(start, 0, length)),
    latOn(hand, clamp(start + span, 0, length)),
    sign,
  )
  const open = placed[0]?.along ?? start
  const close = placed[placed.length - 1]?.along ?? start + span
  const points: LocalPoint[] = []
  for (const point of hand) if (point.along < open) points.push(point)
  points.push(...placed)
  for (const point of hand) if (point.along > close) points.push(point)
  let depth = 0
  for (const point of points) depth = Math.max(depth, Math.abs(point.lat))
  return { depth, points }
}

function handLine(
  rng: () => number,
  length: number,
  cross: number,
): LocalPoint[] {
  const steps = 96
  const waves = [0, 1, 2, 3].map((index) => ({
    freq: (index + 1) * (0.7 + rng() * 0.8),
    phase: rng() * Math.PI * 2,
    mag: (0.18 + rng() * 0.2) / (index + 1),
  }))
  const points: LocalPoint[] = [{ along: 0, lat: 0 }]
  let along = 0
  let lat = 0
  let theta = 0
  const ds = length / steps
  for (let index = 1; index <= steps; index += 1) {
    const u = index / steps
    let aim = 0
    for (const wave of waves) {
      aim += Math.sin(wave.freq * Math.PI * u + wave.phase) * wave.mag
    }
    theta += (aim - (lat / length) * 1.5 - theta) * 0.42
    theta = Math.max(-0.55, Math.min(0.55, theta))
    along += Math.cos(theta) * ds
    lat += Math.sin(theta) * ds
    points.push({ along, lat })
  }
  const count = points.length - 1
  const endAlong = points[count].along || length
  const endLat = points[count].lat
  for (let index = 0; index <= count; index += 1) {
    const u = index / count
    points[index].along = (points[index].along / endAlong) * length
    points[index].lat -= endLat * u
  }
  points[0] = { along: 0, lat: 0 }
  points[count] = { along: length, lat: 0 }
  const cap = Math.min(length, cross) * 0.04
  let peak = 0
  for (const point of points) peak = Math.max(peak, Math.abs(point.lat))
  if (peak > cap) {
    const scale = cap / peak
    for (const point of points) point.lat *= scale
  }
  return points
}

function seatTab(
  tab: LocalPoint[],
  start: number,
  span: number,
  b0: number,
  b1: number,
  sign: number,
): LocalPoint[] {
  const chord = Math.hypot(span, b1 - b0) || 1
  const fx = span / chord
  const fy = (b1 - b0) / chord
  const nx = -fy
  const ny = fx
  return tab.map((point) => {
    const dist = span === 0 ? 0 : (point.along / span) * chord
    const side = point.lat * sign
    return {
      along: start + fx * dist + nx * side,
      lat: b0 + fy * dist + ny * side,
    }
  })
}

function latOn(path: LocalPoint[], along: number): number {
  if (path.length === 0 || along <= 0) return 0
  const last = path[path.length - 1]
  if (!last || along >= last.along) return 0
  let lo = 0
  let hi = path.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (path[mid].along < along) lo = mid
    else hi = mid
  }
  const left = path[lo]
  const right = path[hi]
  const span = right.along - left.along
  const fraction = span === 0 ? 0 : (along - left.along) / span
  return left.lat + (right.lat - left.lat) * fraction
}

function pinEnds(points: LocalPoint[]): void {
  const count = points.length - 1
  if (count < 1) return
  const startAlong = points[0].along
  const startLat = points[0].lat
  const endLat = points[count].lat
  for (let index = 0; index <= count; index += 1) {
    const u = index / count
    points[index].along -= startAlong
    points[index].lat -= startLat * (1 - u) + endLat * u
  }
}

function rotateAboutCenter(points: LocalPoint[], angle: number): void {
  const count = points.length - 1
  if (count < 1 || angle === 0) return
  const origin = points[count].along / 2
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  for (const point of points) {
    const x = point.along - origin
    const y = point.lat
    point.along = origin + x * cos - y * sin
    point.lat = x * sin + y * cos
  }
}

function flatEdge(length: number): RazorEdge {
  return {
    depth: 0,
    points: [
      { along: 0, lat: 0 },
      { along: length, lat: 0 },
    ],
  }
}
