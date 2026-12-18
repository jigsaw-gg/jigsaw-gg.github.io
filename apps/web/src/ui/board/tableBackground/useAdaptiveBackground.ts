import { useEffect, useMemo, useState } from 'react'
import {
  analyzeAdaptiveBackground,
  type AdaptiveBackgroundJson,
} from '../../../play/index.ts'
import type { PuzzleSetup } from '../../../play/session.ts'
import type { AdaptiveAuraStamp } from '../../../draw/index.ts'
import { shiftPieceHalo } from './shiftAdaptiveColors.ts'

export type AdaptiveBackgroundState =
  | { status: 'idle' }
  | { status: 'loading' }
  | {
      status: 'ready'
      blockSize: number
      cellW: number
      cellH: number
      stamps: AdaptiveAuraStamp[]
    }
  | { status: 'failed' }

export function useAdaptiveBackground(
  setup: PuzzleSetup,
  enabled: boolean,
): AdaptiveBackgroundState {
  const [result, setResult] = useState<{
    key: string
    state: AdaptiveBackgroundState
  } | null>(null)
  const key = `${setup.imageUrl}|${setup.imageWidth}|${setup.imageHeight}|${setup.pieceCount}|${setup.seed}`

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    analyzeAdaptiveBackground(setup).then(
      (map) => {
        if (cancelled) return
        setResult({ key, state: readyState(map, setup.seed) })
      },
      () => {
        if (cancelled) return
        setResult({ key, state: { status: 'failed' } })
      },
    )
    return () => {
      cancelled = true
    }
  }, [enabled, key, setup])

  return useMemo(() => {
    if (!enabled) return { status: 'idle' }
    if (result?.key !== key) return { status: 'loading' }
    return result.state
  }, [enabled, key, result])
}

function readyState(
  map: AdaptiveBackgroundJson,
  seed: number,
): AdaptiveBackgroundState {
  return {
    status: 'ready',
    blockSize: map.blockSize,
    cellW: map.cellW,
    cellH: map.cellH,
    stamps: map.pieces.map((piece) => ({
      col: piece.col,
      row: piece.row,
      originX: piece.originX,
      originY: piece.originY,
      width: piece.width,
      height: piece.height,
      rgba: shiftPieceHalo(piece, map.cols, seed),
    })),
  }
}
