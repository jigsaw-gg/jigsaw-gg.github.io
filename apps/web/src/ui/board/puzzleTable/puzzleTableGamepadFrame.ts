import { GAMEPAD_POINTER } from '../../../input/dualshock.ts'
import { getState as getGamepadState } from '../../../input/gamepadHandler.ts'
import {
  TRIGGER_ZOOM_PER_SEC,
  groupWorldBounds,
  type PadDirection,
} from '../../../input/gamepadView.ts'
import { zoomCamera, type Camera } from '../../../world/placement/index.ts'
import { GAMEPAD_BLINK_MS } from './puzzleTableShared.ts'
import type {
  PuzzleTableActions,
  PuzzleTableInputState,
} from './puzzleTableInputState.ts'

export type GamepadSteerFrame = {
  dt: number
  leftX: number
  leftY: number
  rightX: number
  rightY: number
  dpadDirection: PadDirection | null
  l1Edge: boolean
  size: { width: number; height: number }
  limits: { min: number; max: number }
  follow: Camera
}

/** Connection, button edges, and trigger zoom. Null means this tick already finished. */
export function openGamepadFrame(
  s: () => PuzzleTableInputState,
  a: () => PuzzleTableActions,
  now: number,
): GamepadSteerFrame | null {
  const clock = s().padClockRef.current
  const dt =
    clock.last === 0
      ? 0
      : Math.min(0.05, Math.max(0, (now - clock.last) / 1000))
  clock.last = now
  const { pad, reading, receiving } = getGamepadState()
  const connected = pad !== null
  if (connected !== s().connectedRef.current) {
    s().connectedRef.current = connected
    s().setGamepadConnected(connected)
    if (!connected && s().helpOpenRef.current) {
      s().helpOpenRef.current = false
      s().setGamepadHelpOpen(false)
    }
  }
  if (receiving && !clock.latched) {
    clock.latched = true
    clock.showUntil = now + GAMEPAD_BLINK_MS
  }
  if (!receiving && now >= clock.showUntil) clock.latched = false
  const show = now < clock.showUntil
  if (show !== s().blinkRef.current) {
    s().blinkRef.current = show
    s().setGamepadBlink(show)
  }
  if (s().boardLockedRef.current) {
    if (s().dragRef.current?.pointerId === GAMEPAD_POINTER) a().finishDrag(true)
    a().syncPadPointer(null, null)
    return null
  }
  if (!reading) {
    clock.l1 = false
    clock.r1 = false
    clock.triangle = false
    clock.circle = false
    clock.square = false
    clock.up = false
    clock.down = false
    clock.leftPad = false
    clock.rightPad = false
    if (s().dragRef.current?.pointerId === GAMEPAD_POINTER) a().finishDrag(true)
    a().syncPadPointer(null, null)
    const interest = s().interestRef.current
    if (interest.x !== 0 || interest.y !== 0) {
      s().interestRef.current = { x: 0, y: 0 }
      const follow = s().followRef.current
      if (
        follow.zoom !== s().viewRef.current.zoom ||
        follow.x !== s().viewRef.current.x ||
        follow.y !== s().viewRef.current.y
      ) {
        s().viewRef.current = follow
        s().setView(follow)
      }
    }
    return null
  }
  const l1Edge = reading.l1 && !clock.l1
  const triangleEdge = reading.triangle && !clock.triangle
  const circleEdge = reading.circle && !clock.circle
  const squareEdge = reading.square && !clock.square
  const upEdge = reading.up && !clock.up
  const downEdge = reading.down && !clock.down
  const leftEdge = reading.leftPad && !clock.leftPad
  const rightEdge = reading.rightPad && !clock.rightPad
  clock.l1 = reading.l1
  clock.r1 = reading.r1
  clock.triangle = reading.triangle
  clock.circle = reading.circle
  clock.square = reading.square
  clock.up = reading.up
  clock.down = reading.down
  clock.leftPad = reading.leftPad
  clock.rightPad = reading.rightPad
  if (triangleEdge) {
    const next = !s().helpOpenRef.current
    s().helpOpenRef.current = next
    s().setGamepadHelpOpen(next)
  }
  if (circleEdge !== squareEdge && a().canTurn()) {
    a().turnFromPad(circleEdge ? 1 : 3)
  }
  /** R1 halves stick speed while held. */
  const stickScale = reading.r1 ? 0.5 : 1
  const leftX = reading.left.x * stickScale
  const leftY = reading.left.y * stickScale
  const rightX = reading.right.x * stickScale
  const rightY = reading.right.y * stickScale
  const dpadDirection: PadDirection | null = rightEdge
    ? 'right'
    : leftEdge
      ? 'left'
      : downEdge
        ? 'down'
        : upEdge
          ? 'up'
          : null
  if (dt === 0) return null

  const size = a().viewportSize()
  if (!size) return null
  let follow = s().followRef.current
  const limits = a().cameraForViewport(size.width, size.height)
  const pull = reading.l2 - reading.r2
  if (pull !== 0 && follow.zoom > 0) {
    const selectedPiece = s().selectionRef.current
      ? s().placementsRef.current.find(
          (piece) => piece.id === s().selectionRef.current,
        )
      : undefined
    const bounds = selectedPiece
      ? groupWorldBounds(
          s().placementsRef.current,
          selectedPiece.group,
          s().layout.cellW,
          s().layout.cellH,
        )
      : null
    const worldX = bounds
      ? (bounds.minX + bounds.maxX) / 2
      : (size.width / 2 - follow.x) / follow.zoom
    const worldY = bounds
      ? (bounds.minY + bounds.maxY) / 2
      : (size.height / 2 - follow.y) / follow.zoom
    follow = zoomCamera(
      follow,
      worldX * follow.zoom + follow.x,
      worldY * follow.zoom + follow.y,
      Math.exp(pull * TRIGGER_ZOOM_PER_SEC * dt),
      limits.min,
      limits.max,
    )
  }
  return {
    dt,
    leftX,
    leftY,
    rightX,
    rightY,
    dpadDirection,
    l1Edge,
    size,
    limits,
    follow,
  }
}
