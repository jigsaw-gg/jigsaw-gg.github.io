import { useLayoutEffect, useRef } from 'react'
import { paintAdaptiveAuras } from '../../../draw/index.ts'
import type { Bounds, Placement } from '../../../world/placement/index.ts'
import type { AdaptiveBackgroundState } from '../tableBackground/useAdaptiveBackground.ts'
import type { SlideOffset } from './puzzleTableShared.ts'

export function AdaptiveAuraCanvas({
  adaptive,
  placements,
  offsets,
  frame,
}: {
  adaptive: AdaptiveBackgroundState
  placements: Placement[]
  offsets: ReadonlyMap<string, SlideOffset>
  frame: Bounds
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const width = Math.max(1, frame.maxX - frame.minX)
  const height = Math.max(1, frame.maxY - frame.minY)

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || adaptive.status !== 'ready') return
    paintAdaptiveAuras(
      canvas,
      frame,
      adaptive.blockSize,
      adaptive.cellW,
      adaptive.cellH,
      adaptive.stamps,
      placements.map((placement) => {
        const slide = offsets.get(placement.id)
        return {
          col: placement.col,
          row: placement.row,
          x: placement.x + (slide?.x ?? 0),
          y: placement.y + (slide?.y ?? 0),
        }
      }),
    )
  }, [adaptive, placements, offsets, frame, width, height])

  if (adaptive.status !== 'ready') return null
  return (
    <canvas
      ref={canvasRef}
      className="play-adaptive-aura"
      aria-hidden="true"
      style={{ left: frame.minX, top: frame.minY, width, height }}
    />
  )
}
