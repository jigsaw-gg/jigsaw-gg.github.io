import { useCallback, useMemo, useState } from 'react'
import type { PuzzleSetup } from '../../../play/session.ts'
import { suggestClothColors } from './suggestClothColors.ts'
import {
  readTableBackgroundPref,
  tableFieldStyle,
  writeTableBackgroundPref,
  type ImageContrast,
  type TableBackgroundPref,
  type TableFieldStyle,
} from './tableBackgroundPref.ts'
import {
  useAdaptiveBackground,
  type AdaptiveBackgroundState,
} from './useAdaptiveBackground.ts'
import { useImageContrast } from './useImageContrast.ts'

const NO_EXTRAS: readonly string[] = []

export function useTableBackground(setup: PuzzleSetup): {
  pref: TableBackgroundPref
  setPref: (pref: TableBackgroundPref) => void
  contrast: ImageContrast
  extras: readonly string[]
  fieldStyle: TableFieldStyle | undefined
  adaptive: AdaptiveBackgroundState
} {
  const [pref, setPrefState] = useState(readTableBackgroundPref)
  const contrast = useImageContrast(setup.imageUrl)
  const extras = useMemo(() => {
    if (contrast.status !== 'ready') return NO_EXTRAS
    return suggestClothColors(contrast.sampledHex, contrast.contrastHex)
  }, [contrast])
  const setPref = useCallback((next: TableBackgroundPref) => {
    setPrefState(next)
    writeTableBackgroundPref(next)
  }, [])
  const adaptive = useAdaptiveBackground(setup, pref.mode === 'adaptive')
  const fieldStyle = useMemo(() => {
    if (pref.mode === 'adaptive' && contrast.status === 'ready') {
      return {
        backgroundColor: contrast.contrastHex,
        backgroundImage: 'none' as const,
      }
    }
    return tableFieldStyle(pref, contrast, extras)
  }, [pref, contrast, extras])
  return {
    pref,
    setPref,
    contrast,
    extras,
    fieldStyle,
    adaptive,
  }
}
