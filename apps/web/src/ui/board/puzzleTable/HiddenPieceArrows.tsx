import { useEffect, useState, type RefObject } from 'react'
import type { Camera, Placement } from '../../../world/placement/index.ts'
import { MiniButtonTooltip } from '../../components/MiniButtonTooltip.tsx'
import { useI18n } from '../../i18n/useI18n.ts'
import {
  hiddenPieceArrows,
  type HiddenPieceArrow,
  type HiddenPieceEdge,
} from './hiddenPieceArrows.ts'
import type { SlideOffset } from './puzzleTableShared.ts'

export function HiddenPieceArrows({
  viewportRef,
  view,
  placements,
  offsets,
  cellW,
  cellH,
  enabled,
  onReveal,
}: {
  viewportRef: RefObject<HTMLDivElement | null>
  view: Camera
  placements: readonly Placement[]
  offsets: ReadonlyMap<string, SlideOffset>
  cellW: number
  cellH: number
  enabled: boolean
  onReveal: (pieceIds: readonly string[]) => void
}) {
  const { messages } = useI18n()
  const size = useViewportSize(viewportRef)
  if (!enabled || size.width < 2 || size.height < 2) return null
  const arrows = hiddenPieceArrows(
    view,
    size.width,
    size.height,
    placements,
    offsets,
    cellW,
    cellH,
  )
  if (arrows.length === 0) return null
  return (
    <div className="play-hidden-arrows">
      {arrows.map((arrow) => (
        <HiddenPieceArrowButton
          key={arrow.key}
          arrow={arrow}
          label={messages.play.hiddenPiecesReveal(arrow.count)}
          onReveal={onReveal}
        />
      ))}
    </div>
  )
}

function HiddenPieceArrowButton({
  arrow,
  label,
  onReveal,
}: {
  arrow: HiddenPieceArrow
  label: string
  onReveal: (pieceIds: readonly string[]) => void
}) {
  const angle = (Math.atan2(arrow.dirY, arrow.dirX) * 180) / Math.PI
  return (
    <MiniButtonTooltip
      label={label}
      side={hiddenArrowTooltipSide(arrow.key)}
      className="play-hidden-arrow-tip"
      style={{ left: arrow.x, top: arrow.y }}
    >
      <button
        type="button"
        className="play-hidden-arrow"
        aria-label={label}
        onPointerDown={(event) => event.stopPropagation()}
        onPointerUp={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          onReveal(arrow.pieceIds)
        }}
      >
        <svg
          className="play-hidden-arrow__glyph"
          viewBox="0 0 24 24"
          aria-hidden="true"
          style={{ transform: `rotate(${angle}deg)` }}
        >
          <path
            fill="currentColor"
            d="M4 11h10.2L10.6 7.4 12 6l6 6-6 6-1.4-1.4L14.2 13H4z"
          />
        </svg>
        <span className="play-hidden-arrow__count">{arrow.count}</span>
      </button>
    </MiniButtonTooltip>
  )
}

function hiddenArrowTooltipSide(edge: HiddenPieceEdge) {
  if (edge === 'left') return 'end'
  if (edge === 'right') return 'start'
  if (edge === 'bottom') return 'above'
  return 'below'
}

function useViewportSize(viewportRef: RefObject<HTMLDivElement | null>): {
  width: number
  height: number
} {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const update = () => {
      setSize({ width: viewport.clientWidth, height: viewport.clientHeight })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [viewportRef])
  return size
}
