import { useEffect, useRef } from 'react'
import { hapticNotification } from '../../../telegram/webApp.ts'
import {
  fitCamera,
  isPuzzleComplete,
  pieceBounds,
} from '../../../world/placement/index.ts'
import {
  WIN_CAMERA_MS,
  WIN_CELEBRATE_MS,
  WIN_FINISH_DELAY_MS,
  allowsMotion,
  winFitMargin,
} from './puzzleTableShared.ts'
import type { PuzzleTableBoard } from './usePuzzleTableBoard.ts'
import type { PuzzleTableInteraction } from './usePuzzleTableInteraction.ts'

export function usePuzzleTableWin(
  board: PuzzleTableBoard,
  interaction: PuzzleTableInteraction,
  active: boolean,
) {
  const {
    viewportRef,
    placementsRef,
    layout,
    opening,
    followRef,
    viewRef,
    setView,
    userAdjustedRef,
  } = board
  const {
    boardLockedRef,
    winHandledRef,
    dragRef,
    finishDragRef,
    panRef,
    cruiseRef,
    cruiseFrameRef,
    stickFrameRef,
    setPanning,
    setPanStick,
    setCruiseStick,
    setHandover,
    handoverRef,
    handoverTimerRef,
    setNear,
    setPadGroup,
    setPadHoverGroup,
    setPadPointer,
    selectionRef,
    padGroupRef,
    padHoverRef,
    padPointerRef,
    interestRef,
    winCameraFrameRef,
    winHideTimerRef,
    setBoardLocked,
    setCelebrating,
  } = interaction
  const { placements } = board
  const puzzleComplete = isPuzzleComplete(placements)
  const layoutRef = useRef(layout)
  const wasActiveRef = useRef(false)
  const sawIncompleteRef = useRef(false)
  const winDelayTimerRef = useRef(0)

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const fit = () => {
      const rect = viewport.getBoundingClientRect()
      if (rect.width < 2 || rect.height < 2) return
      if (boardLockedRef.current) {
        const bounds = pieceBounds(
          placementsRef.current,
          layout.cellW,
          layout.cellH,
          layout.pad,
        )
        const next = fitCamera(
          rect.width,
          rect.height,
          bounds,
          winFitMargin(rect.width, rect.height),
        )
        interestRef.current = { x: 0, y: 0 }
        followRef.current = next
        viewRef.current = next
        setView(next)
        return
      }
      if (userAdjustedRef.current) return
      const next = fitCamera(rect.width, rect.height, opening, 0)
      interestRef.current = { x: 0, y: 0 }
      followRef.current = next
      viewRef.current = next
      setView(next)
    }
    const observer = new ResizeObserver(fit)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [
    opening,
    layout.cellW,
    layout.cellH,
    layout.pad,
    viewportRef,
    boardLockedRef,
    placementsRef,
    layout,
    interestRef,
    followRef,
    viewRef,
    setView,
    userAdjustedRef,
  ])

  useEffect(() => {
    layoutRef.current = layout
  }, [layout])

  useEffect(() => {
    return () => {
      window.clearTimeout(winDelayTimerRef.current)
      winDelayTimerRef.current = 0
    }
  }, [])

  useEffect(() => {
    const startWin = () => {
      if (winHandledRef.current) return
      winHandledRef.current = true
      boardLockedRef.current = true
      setBoardLocked(true)
      setCelebrating(true)
      hapticNotification('success')

      if (dragRef.current) finishDragRef.current(true)
      panRef.current = null
      cruiseRef.current = null
      cancelAnimationFrame(cruiseFrameRef.current)
      cruiseFrameRef.current = 0
      cancelAnimationFrame(stickFrameRef.current)
      stickFrameRef.current = 0
      setPanning(false)
      setPanStick(null)
      setCruiseStick(null)
      setHandover(null)
      handoverRef.current = null
      window.clearTimeout(handoverTimerRef.current)
      handoverTimerRef.current = 0
      setNear(null)
      setPadGroup(null)
      setPadHoverGroup(null)
      setPadPointer(null)
      selectionRef.current = null
      padGroupRef.current = null
      padHoverRef.current = null
      padPointerRef.current = null
      interestRef.current = { x: 0, y: 0 }

      const currentLayout = layoutRef.current
      const viewport = viewportRef.current
      if (viewport) {
        const rect = viewport.getBoundingClientRect()
        if (rect.width >= 2 && rect.height >= 2) {
          const from = followRef.current
          const bounds = pieceBounds(
            placementsRef.current,
            currentLayout.cellW,
            currentLayout.cellH,
            currentLayout.pad,
          )
          const to = fitCamera(
            rect.width,
            rect.height,
            bounds,
            winFitMargin(rect.width, rect.height),
          )
          userAdjustedRef.current = true
          cancelAnimationFrame(winCameraFrameRef.current)
          if (!allowsMotion()) {
            followRef.current = to
            viewRef.current = to
            setView(to)
          } else {
            const started = performance.now()
            const tick = (now: number) => {
              const t = Math.min(1, (now - started) / WIN_CAMERA_MS)
              const ease = 1 - (1 - t) ** 3
              const next = {
                zoom: from.zoom + (to.zoom - from.zoom) * ease,
                x: from.x + (to.x - from.x) * ease,
                y: from.y + (to.y - from.y) * ease,
              }
              followRef.current = next
              viewRef.current = next
              setView(next)
              if (t < 1) {
                winCameraFrameRef.current = requestAnimationFrame(tick)
                return
              }
              winCameraFrameRef.current = 0
            }
            winCameraFrameRef.current = requestAnimationFrame(tick)
          }
        }
      }

      window.clearTimeout(winHideTimerRef.current)
      winHideTimerRef.current = window.setTimeout(() => {
        winHideTimerRef.current = 0
        setCelebrating(false)
      }, WIN_CELEBRATE_MS)
    }

    if (!active) {
      wasActiveRef.current = false
      sawIncompleteRef.current = false
      window.clearTimeout(winDelayTimerRef.current)
      winDelayTimerRef.current = 0
      return
    }

    if (!wasActiveRef.current) {
      wasActiveRef.current = true
      sawIncompleteRef.current = !puzzleComplete
      if (puzzleComplete && !winHandledRef.current) startWin()
      return
    }

    if (!puzzleComplete) {
      sawIncompleteRef.current = true
      window.clearTimeout(winDelayTimerRef.current)
      winDelayTimerRef.current = 0
      return
    }

    if (winHandledRef.current || winDelayTimerRef.current) return

    if (!sawIncompleteRef.current) {
      startWin()
      return
    }

    winDelayTimerRef.current = window.setTimeout(() => {
      winDelayTimerRef.current = 0
      startWin()
    }, WIN_FINISH_DELAY_MS)
    // startWin closes over stable refs and setters from the board hooks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, puzzleComplete])
}
