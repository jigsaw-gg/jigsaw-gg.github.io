import { cursorColor } from '../../../world/groups.ts'
import type { WireTraceTrack } from '../../../world/wireTraceBuffer.ts'

const KIND_STROKE: Record<WireTraceTrack['kind'], string> = {
  cursor: '#0ea5e9',
  held_anchor: '#f97316',
  piece_rest: 'rgba(148, 163, 184, 0.55)',
}

export function WireTrackOverlay({
  tracks,
  playW,
  playH,
  zoom,
}: {
  tracks: readonly WireTraceTrack[]
  playW: number
  playH: number
  zoom: number
}) {
  if (tracks.length === 0) return null
  const strokeWidth = Math.max(1.2, 2 / Math.max(zoom, 0.35))

  return (
    <svg
      className="wire-tracks"
      width={playW}
      height={playH}
      viewBox={`0 0 ${playW} ${playH}`}
      aria-hidden="true"
    >
      {tracks.map((track) => {
        const points = track.points.map((p) => `${p.x},${p.y}`).join(' ')
        const stroke =
          track.kind === 'cursor' && track.playerId
            ? cursorColor(track.playerId)
            : track.kind === 'held_anchor' && track.playerId
              ? cursorColor(track.playerId)
              : KIND_STROKE[track.kind]
        const dash =
          track.kind === 'held_anchor'
            ? '6 4'
            : track.kind === 'piece_rest'
              ? '2 3'
              : undefined
        return (
          <polyline
            key={track.key}
            points={points}
            fill="none"
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={dash}
            opacity={track.kind === 'piece_rest' ? 0.85 : 1}
          />
        )
      })}
    </svg>
  )
}
