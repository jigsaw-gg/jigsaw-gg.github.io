/**
 * Circular fading brush and weighted-median halo for one piece.
 *
 * Edge color is read with the short brush. Alpha is then stretched out to
 * HALO_REACH times that radius.
 */

import type { PieceModel } from '../../jigsaw/index.ts'
import { rasterCoverage, pieceBounds } from './coverage.ts'
import { nearestFeature } from './distance.ts'
import {
  linearToU8,
  sampleGridFromColors,
  type AdaptiveColorGrid,
  type SampleGrid,
} from './grid.ts'
import type { AdaptiveAuraStamp } from './models.ts'

export function buildAdaptiveStamps(
  grid: AdaptiveColorGrid,
  puzzle: {
    cellW: number
    cellH: number
    pieces: readonly PieceModel[]
  },
): AdaptiveAuraStamp[] {
  const sample = sampleGridFromColors(grid, puzzle.cellW, puzzle.cellH)
  return puzzle.pieces.map((piece) => samplePiece(piece, sample))
}

function samplePiece(piece: PieceModel, grid: SampleGrid): AdaptiveAuraStamp {
  const block = grid.block
  const colorRadius = Math.max(1, grid.radiusBlocks)
  const haloRadius = Math.max(colorRadius, grid.haloBlocks)
  const bounds = pieceBounds(piece.points)
  const halo = haloRadius * block
  const originX = Math.floor((Math.floor(bounds.minX) - halo) / block)
  const originY = Math.floor((Math.floor(bounds.minY) - halo) / block)
  const endX = Math.floor((Math.ceil(bounds.maxX) + halo + block - 1) / block)
  const endY = Math.floor((Math.ceil(bounds.maxY) + halo + block - 1) / block)
  const width = Math.max(1, endX - originX + 1)
  const height = Math.max(1, endY - originY + 1)

  const cover = rasterCoverage(
    piece.points,
    originX,
    originY,
    width,
    height,
    grid,
  )
  const feature = Array.from(cover, (coverage) => coverage > 0.02)
  const nearest = nearestFeature(feature, width, height)

  const rgba = new Uint8ClampedArray(width * height * 4)
  const colors = new Map<string, [number, number, number] | null>()
  const reach = haloRadius
  for (let ly = 0; ly < height; ly += 1) {
    for (let lx = 0; lx < width; lx += 1) {
      const index = ly * width + lx
      const coverage = cover[index] ?? 0
      if (coverage > 0.92) continue
      const source = nearest[index]
      if (!source) continue
      const dx = lx - source.x
      const dy = ly - source.y
      const dist = Math.hypot(dx, dy)
      if (dist > reach) continue
      const key = `${source.x}:${source.y}`
      let color = colors.get(key)
      if (color === undefined) {
        color = edgeColor(
          source,
          {
            originX,
            originY,
            width,
            height,
            cover,
            colorRadius,
          },
          grid,
        )
        colors.set(key, color)
      }
      if (!color) continue
      const t = dist / reach
      const fade = (1 - t) * (1 - t) * (1 - coverage)
      const alpha = Math.round(Math.min(255, Math.max(0, fade * 255)))
      if (alpha === 0) continue
      const i = index * 4
      rgba[i] = color[0]
      rgba[i + 1] = color[1]
      rgba[i + 2] = color[2]
      rgba[i + 3] = alpha
    }
  }

  return {
    col: piece.col,
    row: piece.row,
    originX,
    originY,
    width,
    height,
    rgba,
  }
}

type Stamp = {
  originX: number
  originY: number
  width: number
  height: number
  cover: Float64Array
  colorRadius: number
}

function edgeColor(
  at: { x: number; y: number },
  stamp: Stamp,
  grid: SampleGrid,
): [number, number, number] | null {
  const radiusBlocks = stamp.colorRadius
  const radius = radiusBlocks
  const samples: Array<{
    weight: number
    luma: number
    r: number
    g: number
    b: number
  }> = []
  let weightSum = 0
  for (let oy = -radiusBlocks; oy <= radiusBlocks; oy += 1) {
    for (let ox = -radiusBlocks; ox <= radiusBlocks; ox += 1) {
      const dist = Math.hypot(ox, oy)
      if (dist > radius) continue
      const px = at.x + ox
      const py = at.y + oy
      if (px < 0 || py < 0 || px >= stamp.width || py >= stamp.height) continue
      const srcCover = stamp.cover[py * stamp.width + px] ?? 0
      if (srcCover <= 0.02) continue
      const t = dist / radius
      const falloff = (1 - t) * (1 - t)
      const weight = falloff * srcCover
      if (weight <= 1e-6) continue
      const bx = stamp.originX + px
      const by = stamp.originY + py
      if (bx < 0 || by < 0 || bx >= grid.blocksX || by >= grid.blocksY) continue
      const color = grid.colors[by * grid.blocksX + bx]
      if (!color?.opaque) continue
      const luma = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b
      samples.push({
        weight,
        luma,
        r: color.r,
        g: color.g,
        b: color.b,
      })
      weightSum += weight
    }
  }
  if (samples.length === 0 || weightSum <= 1e-6) return null
  samples.sort((a, b) => a.luma - b.luma)
  let walked = 0
  let picked = samples[Math.floor(samples.length / 2)] ?? samples[0]
  if (!picked) return null
  for (const sample of samples) {
    walked += sample.weight
    if (walked >= weightSum * 0.5) {
      picked = sample
      break
    }
  }
  return [linearToU8(picked.r), linearToU8(picked.g), linearToU8(picked.b)]
}
