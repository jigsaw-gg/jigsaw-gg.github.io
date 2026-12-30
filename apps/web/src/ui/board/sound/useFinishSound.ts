import { useEffect, useRef } from 'react'
import { isPuzzleComplete } from '../../../world/placement/index.ts'
import type { Placement } from '../../../world/placement/index.ts'
import { WIN_FINISH_DELAY_MS } from '../puzzleTable/puzzleTableShared.ts'
import {
  playFinishSound,
  unlockAllFinishSounds,
  unlockFinishSound,
} from './finishSound.ts'

export function useFinishSound(
  placements: readonly Placement[],
  active: boolean,
  enabled: boolean,
  seed: number,
  won: boolean,
): void {
  const wasActiveRef = useRef(false)
  const sawIncompleteRef = useRef(false)
  const pendingRef = useRef(false)
  const playedRef = useRef(false)
  const timerRef = useRef(0)
  const enabledRef = useRef(enabled)
  const seedRef = useRef(seed)

  useEffect(() => {
    enabledRef.current = enabled
    seedRef.current = seed
  }, [enabled, seed])

  useEffect(() => {
    const unlock = () => {
      unlockFinishSound(seedRef.current)
      unlockAllFinishSounds()
    }
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [])

  useEffect(() => {
    return () => {
      window.clearTimeout(timerRef.current)
      timerRef.current = 0
    }
  }, [])

  useEffect(() => {
    if (!active) {
      wasActiveRef.current = false
      sawIncompleteRef.current = false
      pendingRef.current = false
      playedRef.current = false
      window.clearTimeout(timerRef.current)
      timerRef.current = 0
      return
    }

    const complete = won || isPuzzleComplete(placements)
    if (!wasActiveRef.current) {
      wasActiveRef.current = true
      sawIncompleteRef.current = !complete
      return
    }
    if (!complete) {
      sawIncompleteRef.current = true
      pendingRef.current = false
      window.clearTimeout(timerRef.current)
      timerRef.current = 0
      return
    }
    if (!sawIncompleteRef.current || playedRef.current || pendingRef.current) {
      return
    }

    pendingRef.current = true
    timerRef.current = window.setTimeout(() => {
      timerRef.current = 0
      pendingRef.current = false
      playedRef.current = true
      if (!enabledRef.current) return
      playFinishSound(seedRef.current)
    }, WIN_FINISH_DELAY_MS)
  }, [placements, active, won])
}
