import { useEffect, useMemo, useRef, useState } from 'react'
import { buildPuzzle } from '../../../jigsaw/index.ts'
import type { PuzzleSetup } from '../../../play/session.ts'
import {
  fitCamera,
  pieceBounds,
  pieceId,
  playArea,
  scatterPieces,
  type Camera,
  type Placement,
} from '../../../world/placement/index.ts'
import { buildPieceShapes } from './cheatNeighbors.ts'

export function usePuzzleTableBoard(
  setup: PuzzleSetup,
  sharedPlacements: Placement[],
) {
  const model = useMemo(() => buildPuzzle(setup), [setup])
  const layout = useMemo(
    () => scatterPieces(model, setup.seed),
    [model, setup.seed],
  )
  const [image, setImage] = useState<HTMLImageElement | null>(null)
  const [failed, setFailed] = useState(false)
  const [placements, setPlacements] = useState(sharedPlacements)
  const placementsRef = useRef(sharedPlacements)
  const cheatShapes = useMemo(
    () => buildPieceShapes(model.pieces, layout.cellW, layout.cellH),
    [model.pieces, layout.cellW, layout.cellH],
  )
  const cheatPaintOrder = useMemo(
    () => model.pieces.map((piece) => pieceId(piece.col, piece.row)),
    [model.pieces],
  )
  const area = useMemo(() => {
    const base = playArea(layout.playW, layout.playH)
    const pieces = pieceBounds(
      placements,
      layout.cellW,
      layout.cellH,
      layout.pad,
    )
    return {
      minX: Math.min(base.minX, pieces.minX),
      minY: Math.min(base.minY, pieces.minY),
      maxX: Math.max(base.maxX, pieces.maxX),
      maxY: Math.max(base.maxY, pieces.maxY),
    }
  }, [layout, placements])
  const opening = useMemo(() => {
    const pieces = pieceBounds(
      layout.placements,
      layout.cellW,
      layout.cellH,
      layout.pad,
    )
    const { reserve } = layout
    return {
      minX: Math.min(pieces.minX, reserve.minX),
      minY: Math.min(pieces.minY, reserve.minY),
      maxX: Math.max(pieces.maxX, reserve.maxX),
      maxY: Math.max(pieces.maxY, reserve.maxY),
    }
  }, [layout])
  const [view, setView] = useState<Camera>(() =>
    fitCamera(window.innerWidth, window.innerHeight, opening, 0),
  )
  const viewRef = useRef(view)
  const followRef = useRef(view)
  const viewportRef = useRef<HTMLDivElement>(null)
  const userAdjustedRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    const img = new Image()
    img.onload = () => {
      if (!cancelled) {
        setImage(img)
        setFailed(false)
      }
    }
    img.onerror = () => {
      if (!cancelled) {
        setImage(null)
        setFailed(true)
      }
    }
    img.src = setup.imageUrl
    return () => {
      cancelled = true
    }
  }, [setup.imageUrl])

  return {
    model,
    layout,
    image,
    failed,
    placements,
    setPlacements,
    placementsRef,
    cheatShapes,
    cheatPaintOrder,
    area,
    opening,
    view,
    setView,
    viewRef,
    followRef,
    viewportRef,
    userAdjustedRef,
  }
}

export type PuzzleTableBoard = ReturnType<typeof usePuzzleTableBoard>
