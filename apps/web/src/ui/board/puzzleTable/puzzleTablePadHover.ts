import { isDevModeEnabled } from '../../../core/devMode.ts'
import { GAMEPAD_POINTER } from '../../../input/dualshock.ts'
import {
  VIEW_MARGIN,
  boundsVisible,
  cameraWithInterest,
  groupWorldBounds,
  piecesVisible,
} from '../../../input/gamepadView.ts'
import { cameraLimits } from '../../../world/placement/index.ts'
import { createPuzzleTablePadAim } from './puzzleTablePadAim.ts'
import type {
  PuzzleTableActions,
  PuzzleTableInputState,
} from './puzzleTableInputState.ts'

export type PuzzleTablePadHoverActions = Pick<
  PuzzleTableActions,
  | 'viewportSize'
  | 'cameraForViewport'
  | 'revealGroup'
  | 'clearPadSelection'
  | 'selectHoveredPad'
  | 'syncPadPointer'
  | 'hoverJump'
>

export function createPuzzleTablePadHover(
  s: () => PuzzleTableInputState,
  a: () => PuzzleTableActions,
) {
  function viewportSize(): { width: number; height: number } | null {
    const viewport = s().viewportRef.current
    if (!viewport) return null
    const rect = viewport.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) return null
    return { width: rect.width, height: rect.height }
  }

  function cameraForViewport(width: number, height: number) {
    return cameraLimits(
      width,
      height,
      s().area,
      Math.min(s().layout.cellW, s().layout.cellH),
    )
  }

  function revealGroup(group: string) {
    const size = viewportSize()
    const follow = s().followRef.current
    if (!size || !follow) return
    if (
      piecesVisible(
        follow,
        size.width,
        size.height,
        s().placementsRef.current,
        s().layout.cellW,
        s().layout.cellH,
      )
    ) {
      return
    }
    const bounds = groupWorldBounds(
      s().placementsRef.current,
      group,
      s().layout.cellW,
      s().layout.cellH,
    )
    if (!bounds || boundsVisible(follow, size.width, size.height, bounds)) {
      return
    }
    const limits = cameraForViewport(size.width, size.height)
    const next = cameraWithInterest(
      follow,
      bounds,
      0,
      0,
      size.width,
      size.height,
      limits.min,
      VIEW_MARGIN,
    )
    if (
      next.zoom === follow.zoom &&
      next.x === follow.x &&
      next.y === follow.y
    ) {
      return
    }
    s().userAdjustedRef.current = true
    a().commitView(next)
  }

  function clearPadSelection() {
    if (s().dragRef.current?.pointerId === GAMEPAD_POINTER) a().finishDrag(true)
    s().selectionRef.current = null
    s().padGroupRef.current = null
    s().interestRef.current = { x: 0, y: 0 }
    s().setPadGroup(null)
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

  function selectHoveredPad(id: string) {
    const existing = s().dragRef.current
    if (existing && existing.pointerId !== GAMEPAD_POINTER) {
      return
    }
    if (s().dragRef.current?.pointerId === GAMEPAD_POINTER) a().finishDrag(true)
    const placement = s().placementsRef.current.find((piece) => piece.id === id)
    if (!placement) return
    s().selectionRef.current = placement.id
    s().padGroupRef.current = placement.group
    s().setPadGroup(placement.group)
    s().setFrontGroup(placement.group)
    syncPadPointer(null, null, null)
    revealGroup(placement.group)
    a().beginGamepadDrag(placement.id)
    if (isDevModeEnabled()) {
      console.log(`gamepad board: select group=${placement.group}`)
    }
  }

  function syncPadPointer(
    next: { x: number; y: number } | null,
    hover: string | null,
    hoverId: string | null = null,
  ) {
    const prev = s().padPointerRef.current
    const prevHover = s().padHoverRef.current
    s().padPointerRef.current = next
    s().padHoverRef.current = hover
    s().padHoverIdRef.current = hoverId
    if (
      (next === null) !== (prev === null) ||
      (next !== null &&
        prev !== null &&
        (Math.abs(next.x - prev.x) > 0.5 || Math.abs(next.y - prev.y) > 0.5))
    ) {
      s().setPadPointer(next)
    }
    if (hover !== prevHover) s().setPadHoverGroup(hover)
  }

  const aim = createPuzzleTablePadAim(s, a)
  const actions: PuzzleTablePadHoverActions = {
    viewportSize,
    cameraForViewport,
    revealGroup,
    clearPadSelection,
    selectHoveredPad,
    syncPadPointer,
    hoverJump: aim.hoverJump,
  }
  return { ...actions, steerUnselected: aim.steerUnselected }
}
