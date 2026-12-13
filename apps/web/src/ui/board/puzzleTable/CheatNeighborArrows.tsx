import type { Placement } from '../../../world/placement/index.ts'
import { cheatArrows, type PieceShape } from './cheatNeighbors.ts'

export function CheatNeighborArrows({
  hoverId,
  placements,
  offsets,
  shapes,
  cellW,
  cellH,
  playW,
  playH,
}: {
  hoverId: string
  placements: readonly Placement[]
  offsets: ReadonlyMap<string, { x: number; y: number }>
  shapes: ReadonlyMap<string, PieceShape>
  cellW: number
  cellH: number
  playW: number
  playH: number
}) {
  const arrows = cheatArrows(hoverId, placements, offsets, shapes, cellW, cellH)
  if (arrows.length === 0) return null
  const span = Math.min(cellW, cellH)
  const halo = Math.max(2, span * 0.035)
  const edge = Math.max(1.25, span * 0.02)

  return (
    <svg
      className="cheat-arrows"
      width={playW}
      height={playH}
      viewBox={`0 0 ${playW} ${playH}`}
      aria-hidden="true"
    >
      {arrows.map((arrow) => (
        <g key={arrow.key}>
          <path
            d={arrow.d}
            fill="none"
            stroke="#fff"
            strokeWidth={halo}
            strokeLinejoin="round"
          />
          <path
            d={arrow.d}
            fill={arrow.color}
            stroke="#0f172a"
            strokeWidth={edge}
            strokeLinejoin="round"
          />
        </g>
      ))}
    </svg>
  )
}
