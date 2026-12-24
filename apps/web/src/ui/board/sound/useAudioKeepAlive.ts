import { useEffect } from 'react'
import { preferredAudioSrc, preloadAudioSrc } from './audioSrc.ts'
import { setAudioKeepAlive } from './audioEngine.ts'

const CONNECT_BASE = '/sounds/sonniss-gdc/piece-connect'
const FINISH_BASES = [
  '/sounds/unlicense/bloom_theme_4',
  '/sounds/unlicense/bloom_theme_5',
  '/sounds/unlicense/meditative_bloom_original',
] as const

/** Keep the output device warm while the board is audible. */
export function useAudioKeepAlive(active: boolean, enabled: boolean): void {
  useEffect(() => {
    preloadAudioSrc(preferredAudioSrc(CONNECT_BASE))
    for (const base of FINISH_BASES) {
      preloadAudioSrc(preferredAudioSrc(base))
    }
  }, [])

  useEffect(() => {
    const hold = active && enabled
    setAudioKeepAlive(hold)
    if (!hold) return

    const resume = () => setAudioKeepAlive(true)
    const onVisible = () => {
      if (document.visibilityState === 'visible') resume()
    }
    window.addEventListener('pointerdown', resume)
    window.addEventListener('keydown', resume)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('pointerdown', resume)
      window.removeEventListener('keydown', resume)
      document.removeEventListener('visibilitychange', onVisible)
      setAudioKeepAlive(false)
    }
  }, [active, enabled])
}
