import { useEffect, useRef } from 'react'
import { event as otelEvent } from '../../../otel/index.ts'
import { cameraLimits, zoomCamera } from '../../../world/placement/index.ts'
import {
  isScreenControl,
  pinchSpan,
  releaseCaptured,
  type PinchSpan,
  type ScreenPoint,
} from './puzzleTableShared.ts'
import type { PuzzleTableBoard } from './usePuzzleTableBoard.ts'
import type { PuzzleTableInteraction } from './usePuzzleTableInteraction.ts'

export function usePuzzleTableGestures(
  board: PuzzleTableBoard,
  interaction: PuzzleTableInteraction,
) {
  const { viewportRef, viewRef, followRef, userAdjustedRef, area, layout } =
    board
  const {
    boardLockedRef,
    cruiseRef,
    commitViewRef,
    publishPointerRef,
    panRef,
    pinchActiveRef,
    finishDragRef,
    stickFrameRef,
    setPanning,
    setPanStick,
    cruiseStickRef,
    setCruiseStick,
    handoverRef,
    setHandover,
    tableActions,
  } = interaction
  const wheelSwipeRef = useRef<WheelSwipe | null>(null)

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    if (!wheelSwipeRef.current) wheelSwipeRef.current = createWheelSwipe()
    const wheelSwipe = wheelSwipeRef.current
    const onWheel = (event: WheelEvent) => {
      if (boardLockedRef.current) return
      const current = viewRef.current
      if (!current) return
      cruiseRef.current = null
      event.preventDefault()
      let delta = event.deltaY
      if (event.deltaMode === 1) delta *= 16
      if (event.deltaMode === 2) delta *= viewport.clientHeight
      if (tableActions.wheelOverPiece(event.clientX, event.clientY)) {
        // A notched mouse click is one discrete turn. A trackpad swipe turns
        // once, then the rest of that gesture is ignored so the piece cannot
        // spin or flip back while the fingers are still moving.
        const turn = wheelSwipe.turn(event, delta)
        if (turn !== 0) {
          tableActions.turnFromWheel(event.clientX, event.clientY, turn)
        }
        publishPointerRef.current(event.clientX, event.clientY)
        return
      }
      reportWheel(event, delta, -1, false, 0, false)
      wheelSwipe.reset()
      const rect = viewport.getBoundingClientRect()
      const limits = cameraLimits(
        rect.width,
        rect.height,
        area,
        Math.min(layout.cellW, layout.cellH),
      )
      const follow = followRef.current
      const cursorX = event.clientX - rect.left
      const cursorY = event.clientY - rect.top
      const worldX = (cursorX - current.x) / current.zoom
      const worldY = (cursorY - current.y) / current.zoom
      const next = zoomCamera(
        follow,
        worldX * follow.zoom + follow.x,
        worldY * follow.zoom + follow.y,
        Math.exp(-delta * 0.0016),
        limits.min,
        limits.max,
      )
      userAdjustedRef.current = true
      commitViewRef.current(next)
      publishPointerRef.current(event.clientX, event.clientY)
    }
    viewport.addEventListener('wheel', onWheel, { passive: false })
    return () => viewport.removeEventListener('wheel', onWheel)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [area, layout, tableActions])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const points: ScreenPoint[] = []
    let pinch: PinchSpan | null = null

    const applyPinch = (prev: PinchSpan, next: PinchSpan) => {
      const current = viewRef.current
      if (!current || prev.dist < 12 || next.dist < 12) return
      const rect = viewport.getBoundingClientRect()
      const limits = cameraLimits(
        rect.width,
        rect.height,
        area,
        Math.min(layout.cellW, layout.cellH),
      )
      const follow = followRef.current
      const cursorX = prev.x - rect.left
      const cursorY = prev.y - rect.top
      const worldX = (cursorX - current.x) / current.zoom
      const worldY = (cursorY - current.y) / current.zoom
      const zoomed = zoomCamera(
        follow,
        worldX * follow.zoom + follow.x,
        worldY * follow.zoom + follow.y,
        next.dist / prev.dist,
        limits.min,
        limits.max,
      )
      const camera = {
        zoom: zoomed.zoom,
        x: zoomed.x + (next.x - prev.x),
        y: zoomed.y + (next.y - prev.y),
      }
      userAdjustedRef.current = true
      commitViewRef.current(camera)
    }

    const onDown = (event: PointerEvent) => {
      if (boardLockedRef.current) return
      if (isScreenControl(event.target)) return
      if (event.pointerType === 'mouse' && event.button !== 0) return
      if (points.some((point) => point.id === event.pointerId)) return
      points.push({
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        target: event.target,
      })
      if (points.length < 2) return
      event.preventDefault()
      event.stopPropagation()
      if (points.length > 2) return
      cruiseRef.current = null
      finishDragRef.current(true)
      panRef.current = null
      cancelAnimationFrame(stickFrameRef.current)
      stickFrameRef.current = 0
      setPanning(false)
      setPanStick(null)
      cruiseStickRef.current = null
      setCruiseStick(null)
      handoverRef.current = null
      setHandover(null)
      for (const point of points) releaseCaptured(viewport, point)
      pinchActiveRef.current = true
      pinch = pinchSpan(points)
    }

    const onMove = (event: PointerEvent) => {
      const point = points.find((item) => item.id === event.pointerId)
      if (!point) return
      point.x = event.clientX
      point.y = event.clientY
      if (!pinchActiveRef.current) return
      const next = pinchSpan(points)
      if (!next || !pinch) return
      event.preventDefault()
      event.stopPropagation()
      applyPinch(pinch, next)
      pinch = next
    }

    const onUp = (event: PointerEvent) => {
      const index = points.findIndex((point) => point.id === event.pointerId)
      if (index < 0) return
      const pinching = pinchActiveRef.current
      points.splice(index, 1)
      if (!pinching) return
      event.stopPropagation()
      if (points.length >= 2) {
        pinch = pinchSpan(points)
        return
      }
      pinch = null
      pinchActiveRef.current = false
    }

    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length < 2) return
      event.preventDefault()
    }

    viewport.addEventListener('pointerdown', onDown, { capture: true })
    viewport.addEventListener('pointermove', onMove, { capture: true })
    viewport.addEventListener('pointerup', onUp, { capture: true })
    viewport.addEventListener('pointercancel', onUp, { capture: true })
    viewport.addEventListener('touchmove', onTouchMove, { passive: false })
    return () => {
      pinchActiveRef.current = false
      viewport.removeEventListener('pointerdown', onDown, { capture: true })
      viewport.removeEventListener('pointermove', onMove, { capture: true })
      viewport.removeEventListener('pointerup', onUp, { capture: true })
      viewport.removeEventListener('pointercancel', onUp, { capture: true })
      viewport.removeEventListener('touchmove', onTouchMove)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [area, layout])
}

/** Pixel deltas this large, with no recent neighbour, are a mouse notch. */
const MOUSE_NOTCH_PX = 50
/** A second pixel event inside this window is the same trackpad swipe. */
const TRACKPAD_BURST_MS = 64
/** Quiet gap that ends a trackpad swipe so the next gesture can turn. */
const TRACKPAD_IDLE_MS = 120
/** Near-stop tick that ends a swipe, even if it lasts only one event. */
const TRACKPAD_VALLEY_PX = 6
/** A rising tick this large after a valley is the next swipe. */
const TRACKPAD_RESTART_PX = 12

type WheelSwipe = {
  turn: (event: WheelEvent, delta: number) => number
  reset: () => void
}

function createWheelSwipe(): WheelSwipe {
  let lastWheelAt = 0
  let swipeLocked = false
  let notchTurnAt = 0
  let peakAbs = 0
  let lastAbs = 0
  let lastSign = 0
  let valley = false

  function reset() {
    lastWheelAt = 0
    swipeLocked = false
    notchTurnAt = 0
    peakAbs = 0
    lastAbs = 0
    lastSign = 0
    valley = false
  }

  function unlock() {
    swipeLocked = false
    notchTurnAt = 0
    peakAbs = 0
    lastAbs = 0
    lastSign = 0
    valley = false
  }

  function lockSwipe(delta: number) {
    swipeLocked = true
    peakAbs = Math.abs(delta)
    lastAbs = Math.abs(delta)
    lastSign = Math.sign(delta)
    valley = false
  }

  function turn(event: WheelEvent, delta: number): number {
    const now = performance.now()
    const gap = lastWheelAt === 0 ? Number.POSITIVE_INFINITY : now - lastWheelAt
    const abs = Math.abs(delta)
    const sign = Math.sign(delta)
    lastWheelAt = now
    if (gap >= TRACKPAD_IDLE_MS) unlock()

    let newSwipe = false
    if (swipeLocked) {
      // A tiny opening tick is not the end of the swipe. Wait until the
      // gesture has peaked, then a near-stop, before treating a rise as new.
      if (peakAbs >= TRACKPAD_RESTART_PX && abs <= TRACKPAD_VALLEY_PX) {
        valley = true
      }
      const reversed =
        lastSign !== 0 && sign !== 0 && sign !== lastSign && abs >= TRACKPAD_RESTART_PX
      const rising = valley && abs >= TRACKPAD_RESTART_PX && abs > lastAbs
      peakAbs = Math.max(peakAbs, abs)
      lastAbs = abs
      if (sign !== 0) lastSign = sign
      // A near-stop, then a new rise, or a clear reverse swipe, is a new
      // gesture. Treat it like a separate mouse-wheel click.
      if (reversed || rising) {
        unlock()
        newSwipe = true
      } else {
        reportWheel(event, delta, gap, true, 0, true)
        return 0
      }
    }

    if (delta === 0) {
      reportWheel(event, delta, gap, false, 0, true)
      return 0
    }

    const burst =
      event.deltaMode === WheelEvent.DOM_DELTA_PIXEL && gap < TRACKPAD_BURST_MS
    // The first large pixel tick can look like a mouse notch. A neighbour
    // right after it is the rest of a trackpad swipe, already turned.
    if (
      !newSwipe &&
      burst &&
      notchTurnAt !== 0 &&
      now - notchTurnAt < TRACKPAD_BURST_MS
    ) {
      lockSwipe(delta)
      reportWheel(event, delta, gap, true, 0, true)
      return 0
    }

    if (!burst || newSwipe) {
      // One isolated wheel event is one turn, even when a mouse click reports
      // a small pixel delta. A following burst is the rest of a trackpad swipe.
      notchTurnAt = now
      if (!isMouseWheelNotch(event)) lockSwipe(delta)
      // Proto: 3 clockwise quarter turns is one counter-clockwise turn.
      const turns = delta > 0 ? 3 : 1
      reportWheel(event, delta, gap, false, turns, true)
      return turns
    }

    lockSwipe(delta)
    reportWheel(event, delta, gap, true, 0, true)
    return 0
  }

  return { turn, reset }
}

function reportWheel(
  event: WheelEvent,
  delta: number,
  gap: number,
  locked: boolean,
  turns: number,
  overPiece: boolean,
) {
  const legacy = (event as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY
  otelEvent('input', 'piece_wheel', {
    deltaY: event.deltaY,
    deltaX: event.deltaX,
    deltaMode: event.deltaMode,
    wheelDeltaY: typeof legacy === 'number' ? legacy : 0,
    gapMs: Number.isFinite(gap) ? Math.round(gap) : -1,
    locked,
    quarterTurns: turns,
    pixelDelta: delta,
    overPiece,
  })
}

/** Line/page wheels, and isolated pixel ticks, are mouse notches. */
function isMouseWheelNotch(event: WheelEvent): boolean {
  if (event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) return true
  // Chrome fills wheelDeltaY with ±120 for trackpads too, so that field
  // cannot tell a mouse click from a swipe.
  if (event.deltaX !== 0) return false
  return Math.abs(event.deltaY) >= MOUSE_NOTCH_PX
}
