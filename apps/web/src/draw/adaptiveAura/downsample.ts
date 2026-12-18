import type { AdaptiveAuraStamp } from './models.ts'

const downsampled = new WeakMap<
  AdaptiveAuraStamp,
  Map<number, AdaptiveAuraStamp>
>()

/** Average a stamp onto a coarser block grid. Stride 1 returns the source. */
export function stampAtStride(
  stamp: AdaptiveAuraStamp,
  stride: number,
): AdaptiveAuraStamp {
  if (stride <= 1) return stamp
  let byStride = downsampled.get(stamp)
  if (!byStride) {
    byStride = new Map()
    downsampled.set(stamp, byStride)
  }
  const cached = byStride.get(stride)
  if (cached) return cached
  const next = downsampleStamp(stamp, stride)
  byStride.set(stride, next)
  return next
}

function downsampleStamp(
  stamp: AdaptiveAuraStamp,
  stride: number,
): AdaptiveAuraStamp {
  const width = Math.max(1, Math.ceil(stamp.width / stride))
  const height = Math.max(1, Math.ceil(stamp.height / stride))
  const rgba = new Uint8ClampedArray(width * height * 4)
  const src = stamp.rgba
  for (let y = 0; y < height; y += 1) {
    const y0 = y * stride
    const y1 = Math.min(stamp.height, y0 + stride)
    for (let x = 0; x < width; x += 1) {
      const x0 = x * stride
      const x1 = Math.min(stamp.width, x0 + stride)
      let red = 0
      let green = 0
      let blue = 0
      let alpha = 0
      let weight = 0
      let count = 0
      for (let sy = y0; sy < y1; sy += 1) {
        const row = sy * stamp.width
        for (let sx = x0; sx < x1; sx += 1) {
          const i = (row + sx) * 4
          const a = src[i + 3] ?? 0
          count += 1
          alpha += a
          if (a === 0) continue
          red += (src[i] ?? 0) * a
          green += (src[i + 1] ?? 0) * a
          blue += (src[i + 2] ?? 0) * a
          weight += a
        }
      }
      const o = (y * width + x) * 4
      if (weight > 0) {
        rgba[o] = Math.round(red / weight)
        rgba[o + 1] = Math.round(green / weight)
        rgba[o + 2] = Math.round(blue / weight)
      }
      rgba[o + 3] = count > 0 ? Math.round(alpha / count) : 0
    }
  }
  return {
    col: stamp.col,
    row: stamp.row,
    originX: stamp.originX,
    originY: stamp.originY,
    width,
    height,
    rgba,
  }
}
