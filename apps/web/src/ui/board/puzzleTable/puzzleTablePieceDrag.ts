import { GAMEPAD_POINTER } from '../../../input/dualshock.ts'
import { event as otelEvent } from '../../../otel/index.ts'
import { thumbSide } from './twoThumb.ts'
import { MOBILE_LAYOUT } from './puzzleTableShared.ts'
import type {
  PuzzleTableActions,
  PuzzleTableInputState,
} from './puzzleTableInputState.ts'

export type PuzzleTablePieceDragActions = Pick<
  PuzzleTableActions,
  | 'finishDrag'
  | 'rememberMembers'
  | 'onPointerDown'
  | 'onPointerMove'
  | 'moveDragTo'
>

export function createPuzzleTablePieceDrag(
  s: () => PuzzleTableInputState,
  a: () => PuzzleTableActions,
): PuzzleTablePieceDragActions {
  function finishDrag(commit: boolean) {
    const drag = s().dragRef.current
    if (!drag) return
    otelEvent('input', 'piece_drag_end', {
      pieceId: drag.id,
      group: drag.group,
      commit,
    })
    s().dragRef.current = null
    a().clearHandover()
    a().showCruiseStick(null)
    s().setDragGroup(null)
    s().setNear(null)
    if (commit) s().onDragEnd(s().placementsRef.current)
    else s().onDragCancel()
  }

  function rememberMembers(drag: { group: string; memberIds: Set<string> }) {
    drag.memberIds = new Set(
      s()
        .placementsRef.current.filter((piece) => piece.group === drag.group)
        .map((piece) => piece.id),
    )
  }

  function onPointerDown(
    event: React.PointerEvent<HTMLCanvasElement>,
    id: string,
  ) {
    if (s().boardLockedRef.current || s().untangleLockedRef.current) return
    if (s().pinchActiveRef.current) return
    if (event.button !== 0) return
    const held = s().dragRef.current
    if (held && held.pointerId !== event.pointerId) {
      const occupied = s().viewportRef.current?.getBoundingClientRect() ?? null
      if (a().twoThumbNow(occupied)) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
    }
    const point = a().playPoint(event)
    const placement = s().placementsRef.current.find((piece) => piece.id === id)
    if (!point || !placement) return
    if (placement.group === s().fixedGroupRef.current) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (s().dragRef.current?.pointerId === GAMEPAD_POINTER) finishDrag(true)
    s().selectionRef.current = null
    s().padGroupRef.current = null
    s().padHoverRef.current = null
    s().padPointerRef.current = null
    s().interestRef.current = { x: 0, y: 0 }
    s().setPadGroup(null)
    s().setPadHoverGroup(null)
    s().setPadPointer(null)
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const memberIds = new Set(
      s()
        .placementsRef.current.filter(
          (piece) => piece.group === placement.group,
        )
        .map((piece) => piece.id),
    )
    const rect = s().viewportRef.current?.getBoundingClientRect() ?? null
    const thumb =
      rect && a().twoThumbNow(rect)
        ? thumbSide(event.clientX - rect.left, rect.width)
        : null
    const cruise =
      thumb !== null ||
      (event.pointerType === 'touch' &&
        window.matchMedia(MOBILE_LAYOUT).matches)
    s().dragRef.current = {
      pointerId: event.pointerId,
      id,
      group: placement.group,
      grabX: point.x - placement.x,
      grabY: point.y - placement.y,
      memberIds,
      cruise,
      clientX: event.clientX,
      clientY: event.clientY,
      thumb,
      handoverSince: null,
      pointerType: event.pointerType,
      downAt: event.timeStamp,
      downX: event.clientX,
      downY: event.clientY,
      travel: 0,
    }
    otelEvent('input', 'piece_drag_start', {
      pieceId: id,
      group: placement.group,
      pointerType: event.pointerType,
      cruise,
    })
    if (cruise) a().beginCruise(event.clientX, event.clientY)
    s().setFrontGroup(placement.group)
    s().setDragGroup(placement.group)
    s().onDrag(s().placementsRef.current, placement.id)
  }

  function onPointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    if (s().pinchActiveRef.current) return
    const drag = s().dragRef.current
    if (!drag || event.pointerId !== drag.pointerId) return
    if (event.buttons === 0) {
      finishDrag(true)
      return
    }
    drag.travel = Math.max(
      drag.travel,
      Math.hypot(event.clientX - drag.downX, event.clientY - drag.downY),
    )
    drag.clientX = event.clientX
    drag.clientY = event.clientY
    a().publishPointer(event.clientX, event.clientY)
    const snapped = moveDragTo(event.clientX, event.clientY)
    if (snapped && event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (s().dragRef.current?.cruise) a().pokeCruise()
    const currentDrag = s().dragRef.current
    if (currentDrag) a().syncHandover(currentDrag)
  }

  function moveDragTo(clientX: number, clientY: number): boolean {
    const drag = s().dragRef.current
    if (!drag) return false
    const point = a().playPoint({ clientX, clientY })
    if (!point) return false
    const rawX = point.x - drag.grabX
    const rawY = point.y - drag.grabY
    const snapped = a().moveDragToWorld(rawX, rawY, point.scale)
    const held = s().dragRef.current
    if (!snapped && held && held.pointerId === drag.pointerId) {
      const anchor = s().placementsRef.current.find(
        (piece) => piece.id === held.id,
      )
      if (anchor && (anchor.x !== rawX || anchor.y !== rawY)) {
        held.grabX = point.x - anchor.x
        held.grabY = point.y - anchor.y
      }
    }
    return snapped
  }

  return {
    finishDrag,
    rememberMembers,
    onPointerDown,
    onPointerMove,
    moveDragTo,
  }
}
