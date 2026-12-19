import { useEffect, useMemo, useState } from 'react'
import { analyzeAdaptiveBackground } from '../../../play/index.ts'
import type { PuzzleSetup } from '../../../play/session.ts'
import { buildPuzzle } from '../../../jigsaw/index.ts'
import {
  buildAdaptiveStamps,
  type AdaptiveAuraStamp,
} from '../../../draw/index.ts'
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
        try {
          setResult({ key, state: readyState(map, setup) })
        } catch {
          setResult({ key, state: { status: 'failed' } })
        }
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
  map: Awaited<ReturnType<typeof analyzeAdaptiveBackground>>,
  setup: PuzzleSetup,
): AdaptiveBackgroundState {
  const puzzle = buildPuzzle(setup)
  const stamps = buildAdaptiveStamps(map, puzzle).map((stamp) => ({
    ...stamp,
    rgba: shiftPieceHalo(
      stamp.rgba,
      stamp.col,
      stamp.row,
      puzzle.cols,
      setup.seed,
    ),
  }))
  return {
    status: 'ready',
    blockSize: map.blockSize,
    cellW: puzzle.cellW,
    cellH: puzzle.cellH,
    stamps,
  }
}
