import { useCallback, useState } from 'react'
import {
  readTableBackgroundPref,
  tableFieldStyle,
  writeTableBackgroundPref,
  type ImageContrast,
  type TableBackgroundPref,
  type TableFieldStyle,
} from './tableBackgroundPref.ts'
import { useImageContrast } from './useImageContrast.ts'

export function useTableBackground(imageUrl: string): {
  pref: TableBackgroundPref
  setPref: (pref: TableBackgroundPref) => void
  contrast: ImageContrast
  fieldStyle: TableFieldStyle | undefined
} {
  const [pref, setPrefState] = useState(readTableBackgroundPref)
  const contrast = useImageContrast(imageUrl)
  const setPref = useCallback((next: TableBackgroundPref) => {
    setPrefState(next)
    writeTableBackgroundPref(next)
  }, [])
  return {
    pref,
    setPref,
    contrast,
    fieldStyle: tableFieldStyle(pref, contrast),
  }
}
