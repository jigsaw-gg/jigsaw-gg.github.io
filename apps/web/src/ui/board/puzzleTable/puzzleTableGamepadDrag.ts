import { GAMEPAD_POINTER } from '../../../input/dualshock.ts'
import {
  PIECE_SPEED_PX,
  VIEW_MARGIN,
  boundsVisible,
  cameraWithInterest,
  groupWorldBounds,
  lookOffset,
  piecesVisible,
} from '../../../input/gamepadView.ts'
import { GAMEPAD_RELEASE_S } from './puzzleTableShared.ts'
import type { GamepadSteerFrame } from './puzzleTableGamepadFrame.ts'
import type {
  PuzzleTableActions,
  PuzzleTableInputState,
} from './puzzleTableInputState.ts'

export type PuzzleTableGamepadDragActions = Pick<
  PuzzleTableActions,
  'beginGamepadDrag' | 'moveDragBy'
>

export function createPuzzleTableGamepadDrag(
  s: () => PuzzleTableInputState,
  a: () => PuzzleTableActions,
) {
  function beginGamepadDrag(id: string): boolean {
    if (s().untangleLockedRef.current) return false
    const placement = s().placementsRef.current.find((piece) => piece.id === id)
    if (!placement) return false
    if (placement.group === s().fixedGroupRef.current) return false
    const existing = s().dragRef.current
    if (existing?.pointerId === GAMEPAD_POINTER) {
      if (existing.id === id) return true
      a().finishDrag(true)
    } else if (existing) {
      return false
    }
    const memberIds = new Set(
      s()
        .placementsRef.current.filter(
          (piece) => piece.group === placement.group,
        )
        .map((piece) => piece.id),
    )
    s().dragRef.current = {
      pointerId: GAMEPAD_POINTER,
      id,
      group: placement.group,
      grabX: 0,
      grabY: 0,
      memberIds,
      cruise: false,
      clientX: 0,
      clientY: 0,
      thumb: null,
      handoverSince: null,
      pointerType: '',
      downAt: 0,
      downX: 0,
      downY: 0,
      travel: 0,
    }
    s().padGroupRef.current = placement.group
    s().setPadGroup(placement.group)
    s().setFrontGroup(placement.group)
    s().setDragGroup(placement.group)
    s().onDrag(s().placementsRef.current, placement.id)
    return true
  }

  function moveDragBy(
    dx: number,
    dy: number,
  ): { dx: number; dy: number } | null {
    const drag = s().dragRef.current
    if (!drag || drag.pointerId !== GAMEPAD_POINTER) return null
    const before = s().placementsRef.current.find(
      (piece) => piece.id === drag.id,
    )
    if (!before) return null
    const scale = s().viewRef.current.zoom > 0 ? s().viewRef.current.zoom : 1
    a().moveDragToWorld(before.x + dx, before.y + dy, scale)
    const held = s().dragRef.current
    if (!held || held.pointerId !== GAMEPAD_POINTER) return null
    const after = s().placementsRef.current.find(
      (piece) => piece.id === held.id,
    )
    if (!after) return null
    return { dx: after.x - before.x, dy: after.y - before.y }
  }

  function steerSelected(frame: GamepadSteerFrame) {
    const clock = s().padClockRef.current
    let follow = frame.follow
    if (frame.l1Edge) a().clearPadSelection()
    a().syncPadPointer(null, null, null)
    const fitAll = piecesVisible(
      follow,
      frame.size.width,
      frame.size.height,
      s().placementsRef.current,
      s().layout.cellW,
      s().layout.cellH,
    )
    const moving = frame.leftX !== 0 || frame.leftY !== 0
    if (moving && s().selectionRef.current) {
      clock.idle = 0
      if (!fitAll) {
        const held = s().placementsRef.current.find(
          (piece) => piece.id === s().selectionRef.current,
        )
        const bounds = held
          ? groupWorldBounds(
              s().placementsRef.current,
              held.group,
              s().layout.cellW,
              s().layout.cellH,
            )
          : null
        if (
          bounds &&
          !boundsVisible(follow, frame.size.width, frame.size.height, bounds)
        ) {
          follow = cameraWithInterest(
            follow,
            bounds,
            0,
            0,
            frame.size.width,
            frame.size.height,
            frame.limits.min,
            VIEW_MARGIN,
          )
        }
      }
      const selectedId = s().selectionRef.current
      if (selectedId && beginGamepadDrag(selectedId)) {
        const shownZoom =
          s().viewRef.current.zoom > 0 ? s().viewRef.current.zoom : 1
        const applied = moveDragBy(
          (frame.leftX * PIECE_SPEED_PX * frame.dt) / shownZoom,
          (frame.leftY * PIECE_SPEED_PX * frame.dt) / shownZoom,
        )
        if (applied && !fitAll) {
          follow = {
            ...follow,
            x: follow.x - applied.dx * follow.zoom,
            y: follow.y - applied.dy * follow.zoom,
          }
        }
      }
    } else if (s().dragRef.current?.pointerId === GAMEPAD_POINTER) {
      clock.idle += frame.dt
      if (clock.idle >= GAMEPAD_RELEASE_S) {
        a().finishDrag(true)
        clock.idle = 0
      }
    }

    const look = !fitAll
      ? lookOffset(
          frame.rightX,
          frame.rightY,
          frame.size.width,
          frame.size.height,
          follow.zoom,
        )
      : { x: 0, y: 0 }
    s().interestRef.current = look
    s().followRef.current = follow
    const shown = a().present(follow)
    if (
      shown.zoom === s().viewRef.current.zoom &&
      shown.x === s().viewRef.current.x &&
      shown.y === s().viewRef.current.y
    ) {
      return
    }
    s().userAdjustedRef.current = true
    s().viewRef.current = shown
    s().setView(shown)
  }

  const actions: PuzzleTableGamepadDragActions = {
    beginGamepadDrag,
    moveDragBy,
  }
  return { ...actions, steerSelected }
}
