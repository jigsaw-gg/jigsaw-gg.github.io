import { useCallback, useState } from 'react'
import { readSoundPref, writeSoundPref } from './soundPref.ts'

export function useSoundPref(): {
  enabled: boolean
  toggle: () => void
} {
  const [enabled, setEnabled] = useState(readSoundPref)
  const toggle = useCallback(() => {
    setEnabled((current) => {
      const next = !current
      writeSoundPref(next)
      return next
    })
  }, [])
  return { enabled, toggle }
}
