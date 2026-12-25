import type { EdgePull } from './edgeCruise.ts'
import { CRUISE_MAX_SPEED } from './edgeCruise.ts'
import {
  HANDOVER_MS,
  handoverMarks,
  oppositeThumb,
  stickDisc,
  thumbSide,
  twoThumbLayout,
} from './twoThumb.ts'
import type { HandoverView, ThumbStickView } from './boardChrome.tsx'
import { MOBILE_LAYOUT, type Drag } from './puzzleTableShared.ts'
import type {
  PuzzleTableActions,
  PuzzleTableInputState,
} from './puzzleTableInputState.ts'

export type PuzzleTablePanActions = Pick<
  PuzzleTableActions,
  | 'twoThumbNow'
  | 'clearHandover'
  | 'syncHandover'
  | 'showCruiseStick'
  | 'cruiseStickView'
  | 'endPan'
  | 'stopPan'
  | 'onViewportPointerDown'
  | 'onViewportPointerMove'
  | 'onViewportPointerMoveCapture'
>

export function createPuzzleTablePan(
  s: () => PuzzleTableInputState,
  a: () => PuzzleTableActions,
): PuzzleTablePanActions {
  function twoThumbNow(rect: DOMRect | null): boolean {
    if (!rect) return false
    return twoThumbLayout(
      window.matchMedia(MOBILE_LAYOUT).matches,
      rect.width,
      rect.height,
    )
  }

  function clearHandover() {
    const drag = s().dragRef.current
    if (drag) drag.handoverSince = null
    window.clearTimeout(s().handoverTimerRef.current)
    s().handoverTimerRef.current = 0
    if (!s().handoverRef.current) return
    s().handoverRef.current = null
    s().setHandover(null)
  }

  function syncHandover(drag: Drag) {
    const rect = s().viewportRef.current?.getBoundingClientRect() ?? null
    if (!drag.thumb || !rect || !twoThumbNow(rect)) {
      clearHandover()
      return
    }
    const localX = drag.clientX - rect.left
    const localY = drag.clientY - rect.top
    const marks = handoverMarks(drag.thumb, localX, rect.width)
    if (!marks) {
      clearHandover()
      return
    }
    const now = performance.now()
    if (drag.handoverSince == null) drag.handoverSince = now
    const elapsed = now - drag.handoverSince
    if (elapsed >= HANDOVER_MS) {
      drag.thumb = oppositeThumb(drag.thumb)
      clearHandover()
      return
    }
    const toward = marks === '>>>' ? 1 : -1
    const view: HandoverView = {
      marks,
      x: rect.width / 2 + toward * 42,
      y: Math.min(rect.height - 36, Math.max(36, localY - 36)),
    }
    const prev = s().handoverRef.current
    if (
      !prev ||
      prev.marks !== view.marks ||
      Math.abs(prev.x - view.x) > 0.5 ||
      Math.abs(prev.y - view.y) > 0.5
    ) {
      s().handoverRef.current = view
      s().setHandover(view)
    }
    if (s().handoverTimerRef.current !== 0) return
    s().handoverTimerRef.current = window.setTimeout(
      () => {
        s().handoverTimerRef.current = 0
        const current = s().dragRef.current
        if (!current || current.pointerId !== drag.pointerId) return
        syncHandover(current)
      },
      Math.max(0, HANDOVER_MS - elapsed),
    )
  }

  function showCruiseStick(next: ThumbStickView | null) {
    if (!s().cruiseStickRef.current && !next) return
    s().cruiseStickRef.current = next
    s().setCruiseStick(next)
  }

  function cruiseStickView(
    drag: Drag,
    rect: DOMRect,
    pull: EdgePull,
  ): ThumbStickView | null {
    if (!drag.thumb || pull.speed < 24) return null
    const localX = drag.clientX - rect.left
    const localY = drag.clientY - rect.top
    const disc = stickDisc(localX, localY, rect.width, rect.height, drag.thumb)
    const strength = Math.min(1, pull.speed / CRUISE_MAX_SPEED)
    const reach = Math.max(strength, 0.35) * disc.radius
    return {
      side: drag.thumb,
      cx: localX - pull.x * reach,
      cy: localY - pull.y * reach,
      radius: disc.radius,
      knobX: localX,
      knobY: localY,
    }
  }

  function endPan(event: React.PointerEvent<HTMLDivElement>) {
    const pan = s().panRef.current
    if (!pan || pan.pointerId !== event.pointerId) return
    stopPan()
  }

  function stopPan() {
    s().panRef.current = null
    cancelAnimationFrame(s().stickFrameRef.current)
    s().stickFrameRef.current = 0
    s().setPanning(false)
    s().setPanStick(null)
  }

  function onViewportPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (s().boardLockedRef.current) return
    if (s().pinchActiveRef.current) return
    if (event.button !== 0 && event.button !== 1) return
    const drag = s().dragRef.current
    if (drag?.pointerId === event.pointerId) return
    const rect = s().viewportRef.current?.getBoundingClientRect() ?? null
    const thumbs = twoThumbNow(rect)
    if (drag && !thumbs) return
    if (s().panRef.current) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    s().userAdjustedRef.current = true
    if (thumbs && rect) {
      const localX = event.clientX - rect.left
      const localY = event.clientY - rect.top
      const side = thumbSide(localX, rect.width)
      s().panRef.current = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        stick: true,
        side,
        disc: stickDisc(localX, localY, rect.width, rect.height, side),
        fingerX: localX,
        fingerY: localY,
        last: 0,
      }
      a().publishPanStick()
      s().setPanning(true)
      a().pokeStickPan()
      return
    }
    s().panRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      stick: false,
      side: null,
      disc: null,
      fingerX: 0,
      fingerY: 0,
      last: 0,
    }
    s().setPanning(true)
  }

  function onViewportPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (s().pinchActiveRef.current) return
    const pan = s().panRef.current
    if (!pan || pan.pointerId !== event.pointerId) return
    if (event.buttons === 0) {
      stopPan()
      a().publishPointer(event.clientX, event.clientY)
      return
    }
    if (pan.stick && pan.disc) {
      const rect = s().viewportRef.current?.getBoundingClientRect()
      if (!rect) return
      pan.fingerX = event.clientX - rect.left
      pan.fingerY = event.clientY - rect.top
      a().publishPanStick()
      a().publishPointer(event.clientX, event.clientY)
      return
    }
    const follow = s().followRef.current
    if (!follow) return
    const next = {
      ...follow,
      x: follow.x + (event.clientX - pan.x),
      y: follow.y + (event.clientY - pan.y),
    }
    pan.x = event.clientX
    pan.y = event.clientY
    a().commitView(next)
    a().publishPointer(event.clientX, event.clientY)
  }

  function onViewportPointerMoveCapture(
    event: React.PointerEvent<HTMLDivElement>,
  ) {
    if (event.pointerType === 'mouse') {
      s().mouseRef.current = { x: event.clientX, y: event.clientY }
    }
    onViewportPointerMove(event)
    if (s().panRef.current?.pointerId === event.pointerId) return
    a().publishPointer(event.clientX, event.clientY)
  }

  return {
    twoThumbNow,
    clearHandover,
    syncHandover,
    showCruiseStick,
    cruiseStickView,
    endPan,
    stopPan,
    onViewportPointerDown,
    onViewportPointerMove,
    onViewportPointerMoveCapture,
  }
}
