export type AdaptiveColorGrid = {
  blockSize: number
  imageWidth: number
  imageHeight: number
  blocksX: number
  blocksY: number
  rgba: Uint8ClampedArray
}

export type BlockColor = {
  r: number
  g: number
  b: number
  opaque: boolean
}

export type SampleGrid = {
  colors: BlockColor[]
  blocksX: number
  blocksY: number
  block: number
  setupW: number
  setupH: number
  radiusBlocks: number
  haloBlocks: number
}

/** Painted aura radius, as a multiple of the edge-color brush. */
export const HALO_REACH = 10

export function decodeBlockColors(grid: AdaptiveColorGrid): BlockColor[] {
  const count = grid.blocksX * grid.blocksY
  const colors: BlockColor[] = new Array(count)
  for (let i = 0; i < count; i += 1) {
    const o = i * 4
    const opaque = (grid.rgba[o + 3] ?? 0) >= 16
    colors[i] = {
      r: opaque ? srgbToLinear(grid.rgba[o] ?? 0) : 0,
      g: opaque ? srgbToLinear(grid.rgba[o + 1] ?? 0) : 0,
      b: opaque ? srgbToLinear(grid.rgba[o + 2] ?? 0) : 0,
      opaque,
    }
  }
  return colors
}

export function sampleGridFromColors(
  grid: AdaptiveColorGrid,
  cellW: number,
  cellH: number,
): SampleGrid {
  const block = Math.max(1, grid.blockSize)
  const radiusPx = brushRadius(cellW, cellH, block)
  const radiusBlocks = Math.max(2, Math.ceil(radiusPx / block))
  const haloBlocks = Math.max(radiusBlocks, radiusBlocks * HALO_REACH)
  return {
    colors: decodeBlockColors(grid),
    blocksX: grid.blocksX,
    blocksY: grid.blocksY,
    block,
    setupW: grid.imageWidth,
    setupH: grid.imageHeight,
    radiusBlocks,
    haloBlocks,
  }
}

function brushRadius(cellW: number, cellH: number, block: number): number {
  return Math.min(block * 8, Math.max(block * 3, Math.min(cellW, cellH) * 0.32))
}

export function srgbToLinear(channel: number): number {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

export function linearToU8(channel: number): number {
  const c = Math.min(1, Math.max(0, channel))
  const srgb = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055
  return Math.round(Math.min(255, Math.max(0, srgb * 255)))
}
