import {
  VIEW_MARGIN,
  piecesVisible,
  groupWorldBounds,
  cameraWithInterest,
} from '../../../input/gamepadView.ts'
import { cameraLimits, type Camera } from '../../../world/placement/index.ts'
import { stickDeflection, STICK_MAX_SPEED } from './twoThumb.ts'
import type { Drag } from './puzzleTableShared.ts'
import type {
  PuzzleTableActions,
  PuzzleTableInputState,
} from './puzzleTableInputState.ts'

export type PuzzleTableCameraActions = Pick<
  PuzzleTableActions,
  | 'present'
  | 'commitView'
  | 'playPoint'
  | 'publishPointer'
  | 'publishPanStick'
  | 'pokeStickPan'
  | 'stickPanTick'
  | 'lockHeldPiece'
>

export function createPuzzleTableCamera(
  s: () => PuzzleTableInputState,
  a: () => PuzzleTableActions,
): PuzzleTableCameraActions {
  function present(follow: Camera): Camera {
    const interest = s().interestRef.current
    const group = s().padGroupRef.current
    const viewport = s().viewportRef.current
    if (
      !group ||
      !viewport ||
      Math.hypot(interest.x, interest.y) * Math.max(follow.zoom, 0) < 0.5
    ) {
      return follow
    }
    const rect = viewport.getBoundingClientRect()
    if (
      piecesVisible(
        follow,
        rect.width,
        rect.height,
        s().placementsRef.current,
        s().layout.cellW,
        s().layout.cellH,
      )
    ) {
      return follow
    }
    const bounds = groupWorldBounds(
      s().placementsRef.current,
      group,
      s().layout.cellW,
      s().layout.cellH,
    )
    if (!bounds) return follow
    const limits = cameraLimits(
      rect.width,
      rect.height,
      s().area,
      Math.min(s().layout.cellW, s().layout.cellH),
    )
    return cameraWithInterest(
      follow,
      bounds,
      interest.x,
      interest.y,
      rect.width,
      rect.height,
      limits.min,
      VIEW_MARGIN,
    )
  }

  function commitView(next: Camera) {
    s().followRef.current = next
    const shown = present(next)
    s().viewRef.current = shown
    s().setView(shown)
  }

  function playPoint(event: { clientX: number; clientY: number }): {
    x: number
    y: number
    scale: number
  } | null {
    const viewport = s().viewportRef.current
    const current = s().viewRef.current
    if (!viewport || !current || current.zoom === 0) return null
    const rect = viewport.getBoundingClientRect()
    return {
      x: (event.clientX - rect.left - current.x) / current.zoom,
      y: (event.clientY - rect.top - current.y) / current.zoom,
      scale: current.zoom,
    }
  }

  function publishPointer(clientX: number, clientY: number) {
    if (!s().active) return
    const point = playPoint({ clientX, clientY })
    if (!point) return
    s().onPointer(point.x, point.y)
  }

  function publishPanStick() {
    const pan = s().panRef.current
    if (!pan?.stick || !pan.disc || !pan.side) {
      s().setPanStick(null)
      return
    }
    const def = stickDeflection(pan.fingerX, pan.fingerY, pan.disc)
    s().setPanStick({
      side: pan.side,
      cx: pan.disc.cx,
      cy: pan.disc.cy,
      radius: pan.disc.radius,
      knobX: def.knobX,
      knobY: def.knobY,
    })
  }

  function pokeStickPan() {
    if (s().stickFrameRef.current !== 0) return
    s().stickFrameRef.current = requestAnimationFrame((now) => {
      s().stickFrameRef.current = 0
      s().stickTickRef.current(now)
    })
  }

  function stickPanTick(now: number) {
    const pan = s().panRef.current
    if (!pan?.stick || !pan.disc || s().pinchActiveRef.current) return
    if (pan.last === 0) {
      pan.last = now
      pokeStickPan()
      return
    }
    const dt = Math.min(0.05, Math.max(0, (now - pan.last) / 1000))
    pan.last = now
    const current = s().viewRef.current
    const viewport = s().viewportRef.current
    if (!current || !viewport) return
    const def = stickDeflection(pan.fingerX, pan.fingerY, pan.disc)
    const speed = def.amount * def.amount * STICK_MAX_SPEED
    if (speed > 1) {
      let next: Camera = {
        ...current,
        x: current.x + def.x * speed * dt,
        y: current.y + def.y * speed * dt,
      }
      const drag = s().dragRef.current
      if (drag && drag.pointerId !== pan.pointerId) {
        next = lockHeldPiece(next, drag, viewport)
      }
      s().userAdjustedRef.current = true
      commitView(next)
      const held = s().dragRef.current
      if (held) publishPointer(held.clientX, held.clientY)
    }
    if (s().panRef.current?.stick) pokeStickPan()
  }

  function lockHeldPiece(
    next: Camera,
    drag: Drag,
    viewport: HTMLDivElement,
  ): Camera {
    const savedGrabX = drag.grabX
    const savedGrabY = drag.grabY
    s().viewRef.current = next
    a().moveDragTo(drag.clientX, drag.clientY)
    const held = s().dragRef.current
    if (!held) return s().viewRef.current
    const anchor = s().placementsRef.current.find(
      (piece) => piece.id === held.id,
    )
    if (!anchor) return next
    const rect = viewport.getBoundingClientRect()
    const cursorX = held.clientX - rect.left
    const cursorY = held.clientY - rect.top
    const screenX = (anchor.x + savedGrabX) * next.zoom + next.x
    const screenY = (anchor.y + savedGrabY) * next.zoom + next.y
    const errX = screenX - cursorX
    const errY = screenY - cursorY
    if (Math.hypot(errX, errY) <= 0.75) return next
    held.grabX = savedGrabX
    held.grabY = savedGrabY
    return { ...next, x: next.x - errX, y: next.y - errY }
  }

  return {
    present,
    commitView,
    playPoint,
    publishPointer,
    publishPanStick,
    pokeStickPan,
    stickPanTick,
    lockHeldPiece,
  }
}
