import { useCallback, useMemo, useState } from 'react'
import { suggestClothColors } from './suggestClothColors.ts'
import {
  readTableBackgroundPref,
  tableFieldStyle,
  writeTableBackgroundPref,
  type ImageContrast,
  type TableBackgroundPref,
  type TableFieldStyle,
} from './tableBackgroundPref.ts'
import { useImageContrast } from './useImageContrast.ts'

const NO_EXTRAS: readonly string[] = []

export function useTableBackground(imageUrl: string): {
  pref: TableBackgroundPref
  setPref: (pref: TableBackgroundPref) => void
  contrast: ImageContrast
  extras: readonly string[]
  fieldStyle: TableFieldStyle | undefined
} {
  const [pref, setPrefState] = useState(readTableBackgroundPref)
  const contrast = useImageContrast(imageUrl)
  const extras = useMemo(() => {
    if (contrast.status !== 'ready') return NO_EXTRAS
    return suggestClothColors(contrast.sampledHex, contrast.contrastHex)
  }, [contrast])
  const setPref = useCallback((next: TableBackgroundPref) => {
    setPrefState(next)
    writeTableBackgroundPref(next)
  }, [])
  const fieldStyle = useMemo(
    () => tableFieldStyle(pref, contrast, extras),
    [pref, contrast, extras],
  )
  return {
    pref,
    setPref,
    contrast,
    extras,
    fieldStyle,
  }
}
