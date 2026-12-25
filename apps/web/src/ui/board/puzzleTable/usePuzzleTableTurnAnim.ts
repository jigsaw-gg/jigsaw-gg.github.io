import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Placement } from '../../../world/placement/index.ts'
import {
  stepTurnAnims,
  syncTurnAnims,
  type TurnAnim,
  type TurnVisual,
} from './puzzleTableTurnAnim.ts'

export function usePuzzleTableTurnAnim(
  placements: Placement[],
  cellW: number,
  cellH: number,
  yieldNonce: number,
): ReadonlyMap<string, TurnVisual> {
  const [visuals, setVisuals] = useState<ReadonlyMap<string, TurnVisual>>(
    () => new Map(),
  )
  const visualsRef = useRef(new Map<string, TurnVisual>())
  const animsRef = useRef(new Map<string, TurnAnim>())
  const prevRef = useRef<Placement[]>([])
  const frameRef = useRef(0)
  const yieldSeen = useRef(yieldNonce)
  const placementsRef = useRef(placements)

  useLayoutEffect(() => {
    placementsRef.current = placements
    const yielded = yieldNonce !== yieldSeen.current
    yieldSeen.current = yieldNonce
    if (yielded) {
      animsRef.current.clear()
      visualsRef.current.clear()
      prevRef.current = placements
      setVisuals(new Map())
      return
    }
    const now = performance.now()
    const changed = syncTurnAnims(
      prevRef.current,
      placements,
      visualsRef.current,
      animsRef.current,
      cellW,
      cellH,
      now,
    )
    prevRef.current = placements
    if (changed) setVisuals(new Map(visualsRef.current))
    if (animsRef.current.size === 0 || frameRef.current) return

    const tick = (stamp: number) => {
      stepTurnAnims(
        placementsRef.current,
        animsRef.current,
        visualsRef.current,
        cellW,
        cellH,
        stamp,
      )
      setVisuals(new Map(visualsRef.current))
      if (animsRef.current.size === 0) {
        frameRef.current = 0
        return
      }
      frameRef.current = requestAnimationFrame(tick)
    }
    frameRef.current = requestAnimationFrame(tick)
  }, [placements, cellW, cellH, yieldNonce])

  useEffect(() => {
    return () => {
      cancelAnimationFrame(frameRef.current)
      frameRef.current = 0
    }
  }, [])

  return visuals
}
