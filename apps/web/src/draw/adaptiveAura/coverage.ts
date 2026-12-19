import type { Point } from '../../jigsaw/index.ts'
import type { SampleGrid } from './grid.ts'

export function rasterCoverage(
  points: readonly Point[],
  originX: number,
  originY: number,
  width: number,
  height: number,
  grid: SampleGrid,
): Float64Array {
  const block = grid.block
  const setupW = grid.setupW
  const setupH = grid.setupH
  const bounds = pieceBounds(points)
  const hits = new Uint8Array(width * height)
  const steps = 4
  const invSteps = 1 / steps
  const xs: number[] = []
  if (points.length >= 3) {
    for (let ly = 0; ly < height; ly += 1) {
      const blockY0 = originY * block + ly * block
      if (blockY0 > bounds.maxY || blockY0 + block < bounds.minY) continue
      for (let sy = 0; sy < steps; sy += 1) {
        const y = originY * block + (ly + (sy + 0.5) * invSteps) * block
        if (y < 0 || y >= setupH) continue
        scanIntersections(points, y, xs)
        if (xs.length < 2) continue
        let span = 0
        for (let lx = 0; lx < width; lx += 1) {
          const blockX0 = originX * block + lx * block
          if (blockX0 > bounds.maxX || blockX0 + block < bounds.minX) continue
          for (let sx = 0; sx < steps; sx += 1) {
            const x = originX * block + (lx + (sx + 0.5) * invSteps) * block
            if (x < 0 || x >= setupW) continue
            while (span + 1 < xs.length && x >= (xs[span + 1] ?? 0)) {
              span += 2
            }
            if (
              span + 1 < xs.length &&
              x >= (xs[span] ?? 0) &&
              x < (xs[span + 1] ?? 0)
            ) {
              hits[ly * width + lx] += 1
            }
          }
        }
      }
    }
  }
  const total = steps * steps
  const cover = new Float64Array(hits.length)
  for (let i = 0; i < hits.length; i += 1) {
    cover[i] = (hits[i] ?? 0) / total
  }
  return cover
}

function scanIntersections(
  points: readonly Point[],
  y: number,
  xs: number[],
): void {
  xs.length = 0
  let j = points.length - 1
  for (let i = 0; i < points.length; i += 1) {
    const pi = points[i]
    const pj = points[j]
    if (!pi || !pj) {
      j = i
      continue
    }
    if (pi.y > y !== pj.y > y) {
      xs.push(((pj.x - pi.x) * (y - pi.y)) / (pj.y - pi.y) + pi.x)
    }
    j = i
  }
  xs.sort((a, b) => a - b)
}

export function pieceBounds(points: readonly Point[]): {
  minX: number
  minY: number
  maxX: number
  maxY: number
} {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const point of points) {
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }
  return { minX, minY, maxX, maxY }
}
