import { cursorColor } from '../../../world/groups/index.ts'
import type { WireTraceTrack } from '../../../world/wireTraceBuffer.ts'

const KIND_STROKE: Record<WireTraceTrack['kind'], string> = {
  cursor: '#0ea5e9',
  held_anchor: '#f97316',
  piece_rest: 'rgba(148, 163, 184, 0.55)',
}

/** Pointer pose restored by GetMissingUpdates, not a live datagram. */
const RECOVERED_CURSOR = '#ef4444'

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
  const z = Math.max(zoom, 0.35)
  const strokeWidth = Math.max(1.2, 2 / z)
  // Screen-constant square around each reported remote cursor sample.
  const cursorMark = Math.max(2.4, 5 / z)
  const cursorHalf = cursorMark / 2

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
        const opacity = track.kind === 'piece_rest' ? 0.85 : 1
        return (
          <g key={track.key} opacity={opacity}>
            <polyline
              points={points}
              fill="none"
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={dash}
            />
            {track.kind === 'cursor'
              ? track.points.map((p) => (
                  <rect
                    key={`${p.t}:${p.x}:${p.y}`}
                    x={p.x - cursorHalf}
                    y={p.y - cursorHalf}
                    width={cursorMark}
                    height={cursorMark}
                    fill="none"
                    stroke={p.recovered ? RECOVERED_CURSOR : stroke}
                    strokeWidth={strokeWidth}
                  />
                ))
              : null}
          </g>
        )
      })}
    </svg>
  )
}
