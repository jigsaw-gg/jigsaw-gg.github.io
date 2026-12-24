import { useEffect, useRef } from 'react'
import type { Placement } from '../../../world/placement/index.ts'
import {
  groupsJustConnected,
  playConnectSound,
  unlockConnectSound,
} from './connectSound.ts'
import { useAudioKeepAlive } from './useAudioKeepAlive.ts'

export function useConnectSound(
  placements: readonly Placement[],
  active: boolean,
  enabled: boolean,
): void {
  const prevRef = useRef<readonly Placement[] | null>(null)
  const wasActiveRef = useRef(false)
  useAudioKeepAlive(active, enabled)

  useEffect(() => {
    const unlock = () => unlockConnectSound()
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [])

  useEffect(() => {
    if (!active) {
      prevRef.current = placements
      wasActiveRef.current = false
      return
    }
    if (!wasActiveRef.current) {
      prevRef.current = placements
      wasActiveRef.current = true
      return
    }
    const prev = prevRef.current
    prevRef.current = placements
    if (!prev || !enabled) return
    if (groupsJustConnected(prev, placements)) playConnectSound()
  }, [placements, active, enabled])
}
