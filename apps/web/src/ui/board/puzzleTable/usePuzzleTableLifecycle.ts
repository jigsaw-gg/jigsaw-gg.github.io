import { useEffect, useRef } from 'react'
import { GAMEPAD_POINTER } from '../../../input/dualshock.ts'
import { isTextEntry } from './puzzleTableRotate.ts'
import { noteDiagBoardMove } from '../../../play/releasePoseDiag.ts'
import type { Placement } from '../../../world/placement/index.ts'
import type { PuzzleTableBoard } from './usePuzzleTableBoard.ts'
import type { PuzzleTableInteraction } from './usePuzzleTableInteraction.ts'

export function usePuzzleTableLifecycle(
  board: PuzzleTableBoard,
  interaction: PuzzleTableInteraction,
  active: boolean,
  sharedPlacements: Placement[],
  yieldNonce: number,
  onPointerGone: () => void,
  onDragCancel: () => void,
  rotationEnabled: boolean,
) {
  const { placementsRef, setPlacements } = board
  const {
    publishPointerRef,
    finishDragRef,
    turnKeyRef,
    commitViewRef,
    gamepadTickRef,
    cruiseTickRef,
    stickTickRef,
    dragRef,
    slideFrameRef,
    cruiseFrameRef,
    stickFrameRef,
    winCameraFrameRef,
    handoverTimerRef,
    winHideTimerRef,
    cruiseRef,
    panRef,
    selectionRef,
    padGroupRef,
    padHoverRef,
    padPointerRef,
    interestRef,
    blinkRef,
    offsetsRef,
    setOffsets,
    setDragGroup,
    setPadGroup,
    setPadHoverGroup,
    setPadPointer,
    setNear,
    tableActions,
  } = interaction
  const { clearHandover, showCruiseStick, finishDrag } = tableActions
  const yieldSeen = useRef(yieldNonce)

  useEffect(() => {
    publishPointerRef.current = tableActions.publishPointer
  })
  useEffect(() => {
    finishDragRef.current = tableActions.finishDrag
    turnKeyRef.current = tableActions.turnFromKey
    commitViewRef.current = tableActions.commitView
    gamepadTickRef.current = tableActions.gamepadTick
    cruiseTickRef.current = tableActions.cruiseTick
    stickTickRef.current = tableActions.stickPanTick
  })
  useEffect(() => {
    if (!active) return
    let frame = 0
    let backup = 0
    const loop = (now: number) => {
      window.clearTimeout(backup)
      gamepadTickRef.current(now)
      frame = requestAnimationFrame(loop)
      backup = window.setTimeout(() => {
        cancelAnimationFrame(frame)
        loop(performance.now())
      }, 50)
    }
    frame = requestAnimationFrame(loop)
    backup = window.setTimeout(() => {
      cancelAnimationFrame(frame)
      loop(performance.now())
    }, 50)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(backup)
    }
    // gamepadTickRef is a stable ref, same list as the previous in-component loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])
  useEffect(() => {
    const onPageHide = () => {
      if (!dragRef.current) return
      finishDrag(true)
    }
    window.addEventListener('pagehide', onPageHide)
    return () => window.removeEventListener('pagehide', onPageHide)
  })
  useEffect(() => {
    if (!active || !rotationEnabled) return
    const onKeyDown = (event: KeyboardEvent) => {
      // The physical key, so R works on any keyboard layout.
      if (event.code !== 'KeyR' || event.repeat) return
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (isTextEntry(event.target)) return
      event.preventDefault()
      turnKeyRef.current(event.shiftKey ? 3 : 1)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [active, rotationEnabled, turnKeyRef])

  useEffect(() => {
    return () => {
      // Latest in-flight ids at unmount, not the zeros captured when this effect started.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      cancelAnimationFrame(slideFrameRef.current)
      cancelAnimationFrame(cruiseFrameRef.current)
      cancelAnimationFrame(stickFrameRef.current)
      // eslint-disable-next-line react-hooks/exhaustive-deps
      cancelAnimationFrame(winCameraFrameRef.current)
      window.clearTimeout(handoverTimerRef.current)
      // eslint-disable-next-line react-hooks/exhaustive-deps
      window.clearTimeout(winHideTimerRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const yielded = yieldNonce !== yieldSeen.current
    yieldSeen.current = yieldNonce
    const shared = sharedPlacements
    if (yielded) {
      dragRef.current = null
      clearHandover()
      showCruiseStick(null)
      setDragGroup(null)
      selectionRef.current = null
      padGroupRef.current = null
      padHoverRef.current = null
      padPointerRef.current = null
      setPadGroup(null)
      setPadHoverGroup(null)
      setPadPointer(null)
      interestRef.current = { x: 0, y: 0 }
      setNear(null)
      offsetsRef.current.clear()
      setOffsets(new Map())
      placementsRef.current = shared
      setPlacements(shared)
      onDragCancel()
      return
    }
    const drag = dragRef.current
    if (!drag) {
      noteDiagBoardMove({
        before: placementsRef.current,
        after: shared,
        source: 'shared',
      })
      placementsRef.current = shared
      setPlacements(shared)
      return
    }
    const local = new Map(
      placementsRef.current.map((piece) => [piece.id, piece]),
    )
    const merged = shared.map((piece) => {
      if (!drag.memberIds.has(piece.id)) return piece
      const kept = local.get(piece.id)
      if (!kept) return piece
      // The drag copy has the live pose. The join stamp arrives on the
      // shared board and must survive that overlay, or the mover's count
      // stays at zero after the pieces have already snapped locally.
      const connectedBy = piece.connectedBy ?? ''
      if ((kept.connectedBy ?? '') === connectedBy) return kept
      return { ...kept, connectedBy }
    })
    placementsRef.current = merged
    setPlacements(merged)
    // Refs and setters are stable; list matches the previous in-component effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedPlacements, yieldNonce, onDragCancel])

  useEffect(() => {
    if (!active) {
      cruiseRef.current = null
      cancelAnimationFrame(cruiseFrameRef.current)
      cruiseFrameRef.current = 0
      panRef.current = null
      cancelAnimationFrame(stickFrameRef.current)
      stickFrameRef.current = 0
      window.clearTimeout(handoverTimerRef.current)
      handoverTimerRef.current = 0
      if (dragRef.current?.pointerId === GAMEPAD_POINTER) {
        finishDragRef.current(true)
      }
      selectionRef.current = null
      padGroupRef.current = null
      padHoverRef.current = null
      padPointerRef.current = null
      interestRef.current = { x: 0, y: 0 }
      blinkRef.current = false
      onPointerGone()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, onPointerGone])

  useEffect(() => () => onPointerGone(), [onPointerGone])
}
