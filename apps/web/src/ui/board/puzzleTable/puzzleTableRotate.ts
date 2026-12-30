import { GAMEPAD_POINTER } from '../../../input/dualshock.ts'
import { event as otelEvent } from '../../../otel/index.ts'
import { rotateGroup } from '../../../world/placement/index.ts'
import type {
  PuzzleTableActions,
  PuzzleTableInputState,
} from './puzzleTableInputState.ts'

/** A touch or pen press this short and still turns the piece. */
export const TAP_MS = 300
export const TAP_TRAVEL_PX = 10
/** Drag id for a turn of a group at rest (claim, turn, release at once). */
export const ROTATE_POINTER = -2

export type PuzzleTableRotateActions = {
  canTurn: () => boolean
  turnHeld: (turns: number) => void
  turnAtRest: (id: string, turns: number) => void
  turnFromPad: (turns: number) => boolean
  turnFromKey: (turns: number) => void
  turnFromWheel: (clientX: number, clientY: number, turns: number) => boolean
  wheelOverPiece: (clientX: number, clientY: number) => boolean
  onViewportContextMenu: (event: React.MouseEvent<HTMLDivElement>) => void
  maybeTurnFromTap: (event: React.PointerEvent<HTMLCanvasElement>) => boolean
}

export function createPuzzleTableRotate(
  s: () => PuzzleTableInputState,
  a: () => PuzzleTableActions,
): PuzzleTableRotateActions {
  function canTurn(): boolean {
    return (
      s().rotationEnabled &&
      s().active &&
      !s().boardLockedRef.current &&
      !s().pinchActiveRef.current
    )
  }

  /**
   * Turn the held group about the held piece. The held piece keeps its pose,
   * so the grab offset holds; the move step then clamps and checks snaps.
   */
  function turnHeld(turns: number) {
    const drag = s().dragRef.current
    if (!drag || !canTurn()) return
    const turned = rotateGroup(
      s().placementsRef.current,
      drag.group,
      drag.id,
      turns,
    )
    const pivot = turned.find((piece) => piece.id === drag.id)
    if (turned === s().placementsRef.current || !pivot) return
    s().placementsRef.current = turned
    s().setPlacements(turned)
    otelEvent('input', 'piece_rotate', {
      pieceId: drag.id,
      group: drag.group,
      quarterTurns: turns,
    })
    s().onRotate(drag.id, turns)
    const scale = s().viewRef.current.zoom > 0 ? s().viewRef.current.zoom : 1
    a().moveDragToWorld(pivot.x, pivot.y, scale)
  }

  /** A turn of a group nobody holds is a claim, the turn and a release. */
  function turnAtRest(id: string, turns: number) {
    if (s().dragRef.current || !canTurn()) return
    const placement = s().placementsRef.current.find((piece) => piece.id === id)
    if (!placement) return
    if (placement.group === s().fixedGroupRef.current) return
    s().dragRef.current = {
      pointerId: ROTATE_POINTER,
      id,
      group: placement.group,
      grabX: 0,
      grabY: 0,
      memberIds: new Set(
        s()
          .placementsRef.current.filter(
            (piece) => piece.group === placement.group,
          )
          .map((piece) => piece.id),
      ),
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
    otelEvent('input', 'piece_drag_start', {
      pieceId: id,
      group: placement.group,
      pointerType: 'rotate',
      cruise: false,
    })
    s().setFrontGroup(placement.group)
    s().onDrag(s().placementsRef.current, id)
    turnHeld(turns)
    if (s().dragRef.current?.pointerId === ROTATE_POINTER) a().finishDrag(true)
  }

  /** Controller target: the selected group, else the hovered piece. */
  function turnFromPad(turns: number): boolean {
    const drag = s().dragRef.current
    if (drag && drag.pointerId !== GAMEPAD_POINTER) return false
    const selected = s().selectionRef.current
    if (selected) {
      if (a().beginGamepadDrag(selected)) turnHeld(turns)
      return true
    }
    const hovered = s().padHoverIdRef.current
    if (!hovered) return false
    turnAtRest(hovered, turns)
    return true
  }

  function pieceAtClient(clientX: number, clientY: number): string | null {
    // Walk the hit stack so a pointer-events overlay cannot hide the piece.
    for (const hit of document.elementsFromPoint(clientX, clientY)) {
      const canvas =
        hit instanceof Element ? hit.closest<HTMLElement>('[data-piece]') : null
      if (!canvas || !s().viewportRef.current?.contains(canvas)) continue
      return canvas.dataset.piece ?? null
    }
    return null
  }

  function turnFromKey(turns: number) {
    if (!canTurn()) return
    if (s().dragRef.current) {
      turnHeld(turns)
      return
    }
    const mouse = s().mouseRef.current
    const id = mouse ? pieceAtClient(mouse.x, mouse.y) : null
    if (id) {
      turnAtRest(id, turns)
      return
    }
    turnFromPad(turns)
  }

  function wheelOverPiece(clientX: number, clientY: number): boolean {
    if (!canTurn()) return false
    const id = pieceAtClient(clientX, clientY)
    if (!id) return false
    const placement = s().placementsRef.current.find((piece) => piece.id === id)
    return Boolean(placement && placement.group !== s().fixedGroupRef.current)
  }

  /** Wheel over a piece turns it; empty table keeps the wheel for zoom. */
  function turnFromWheel(
    clientX: number,
    clientY: number,
    turns: number,
  ): boolean {
    const id = pieceAtClient(clientX, clientY)
    if (!canTurn() || !id) return false
    s().mouseRef.current = { x: clientX, y: clientY }
    if (s().dragRef.current) {
      turnHeld(turns)
      return true
    }
    turnAtRest(id, turns)
    return true
  }

  function onViewportContextMenu(event: React.MouseEvent<HTMLDivElement>) {
    if (!canTurn()) return
    const native = event.nativeEvent as Partial<PointerEvent>
    if (native.pointerType && native.pointerType !== 'mouse') return
    const turns = event.shiftKey ? 3 : 1
    if (s().dragRef.current) {
      event.preventDefault()
      turnHeld(turns)
      return
    }
    const target = event.target
    const id =
      target instanceof Element
        ? (target.closest<HTMLElement>('[data-piece]')?.dataset.piece ?? null)
        : null
    if (!id) return
    event.preventDefault()
    turnAtRest(id, turns)
  }

  function maybeTurnFromTap(
    event: React.PointerEvent<HTMLCanvasElement>,
  ): boolean {
    const drag = s().dragRef.current
    if (!drag || event.pointerId !== drag.pointerId) return false
    const tap =
      event.type === 'pointerup' &&
      (drag.pointerType === 'touch' || drag.pointerType === 'pen') &&
      event.timeStamp - drag.downAt <= TAP_MS &&
      drag.travel < TAP_TRAVEL_PX
    // Turn before the release, so the server sees claim, turn, release.
    if (tap) turnHeld(1)
    return true
  }

  return {
    canTurn,
    turnHeld,
    turnAtRest,
    turnFromPad,
    turnFromKey,
    turnFromWheel,
    wheelOverPiece,
    onViewportContextMenu,
    maybeTurnFromTap,
  }
}

export function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  if (target instanceof HTMLTextAreaElement) return true
  if (target instanceof HTMLSelectElement) return true
  if (!(target instanceof HTMLInputElement)) return false
  return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range'].includes(
    target.type,
  )
}
