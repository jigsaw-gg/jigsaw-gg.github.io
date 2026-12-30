import { useEffect, useRef } from 'react'
import type {
  Bounds,
  Camera,
  Placement,
} from '../../../world/placement/index.ts'
import { cameraFittingVisibleAndPieces } from './hiddenPieceArrows.ts'
import { allowsMotion } from './puzzleTableShared.ts'
import type { PuzzleTableBoard } from './usePuzzleTableBoard.ts'
import type { PuzzleTableInteraction } from './usePuzzleTableInteraction.ts'

const REVEAL_CAMERA_MS = 480

export function useRevealHiddenPieces(
  board: PuzzleTableBoard,
  interaction: PuzzleTableInteraction,
  painted: readonly Placement[],
  layout: { cellW: number; cellH: number; pad: number },
  area: Bounds,
) {
  const { viewportRef, viewRef, followRef, userAdjustedRef } = board
  const { cruiseRef, offsets, tableActions } = interaction
  const revealFrameRef = useRef(0)

  useEffect(() => {
    return () => cancelAnimationFrame(revealFrameRef.current)
  }, [])

  return function revealHiddenPieces(pieceIds: readonly string[]) {
    const viewport = viewportRef.current
    const current = viewRef.current
    if (!viewport || !current || current.zoom === 0) return
    const related = painted.filter((piece) => pieceIds.includes(piece.id))
    if (related.length === 0) return
    const rect = viewport.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) return
    const to = cameraFittingVisibleAndPieces(
      current,
      rect.width,
      rect.height,
      related,
      offsets,
      layout.cellW,
      layout.cellH,
      layout.pad,
      area,
    )
    cruiseRef.current = null
    userAdjustedRef.current = true
    cancelAnimationFrame(revealFrameRef.current)
    const from = followRef.current
    if (!allowsMotion()) {
      tableActions.commitView(to)
      return
    }
    const started = performance.now()
    let last = from
    const tick = (now: number) => {
      if (!sameCamera(followRef.current, last)) {
        revealFrameRef.current = 0
        return
      }
      const t = Math.min(1, (now - started) / REVEAL_CAMERA_MS)
      const ease = 1 - (1 - t) ** 3
      const next = {
        zoom: from.zoom + (to.zoom - from.zoom) * ease,
        x: from.x + (to.x - from.x) * ease,
        y: from.y + (to.y - from.y) * ease,
      }
      last = next
      tableActions.commitView(next)
      if (t < 1) {
        revealFrameRef.current = requestAnimationFrame(tick)
        return
      }
      revealFrameRef.current = 0
    }
    revealFrameRef.current = requestAnimationFrame(tick)
  }
}

function sameCamera(a: Camera, b: Camera): boolean {
  return (
    Math.abs(a.zoom - b.zoom) < 1e-6 &&
    Math.abs(a.x - b.x) < 0.05 &&
    Math.abs(a.y - b.y) < 0.05
  )
}
