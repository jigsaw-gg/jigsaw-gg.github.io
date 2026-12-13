import { createPuzzleTableGamepadDrag } from './puzzleTableGamepadDrag.ts'
import { openGamepadFrame } from './puzzleTableGamepadFrame.ts'
import { createPuzzleTablePadHover } from './puzzleTablePadHover.ts'
import type {
  PuzzleTableActions,
  PuzzleTableInputState,
} from './puzzleTableInputState.ts'

export type PuzzleTableGamepadActions = Pick<
  PuzzleTableActions,
  | 'viewportSize'
  | 'cameraForViewport'
  | 'revealGroup'
  | 'clearPadSelection'
  | 'selectHoveredPad'
  | 'syncPadPointer'
  | 'hoverJump'
  | 'beginGamepadDrag'
  | 'moveDragBy'
  | 'gamepadTick'
>

export function createPuzzleTableGamepad(
  s: () => PuzzleTableInputState,
  a: () => PuzzleTableActions,
): PuzzleTableGamepadActions {
  const hover = createPuzzleTablePadHover(s, a)
  const drag = createPuzzleTableGamepadDrag(s, a)
  return {
    viewportSize: hover.viewportSize,
    cameraForViewport: hover.cameraForViewport,
    revealGroup: hover.revealGroup,
    clearPadSelection: hover.clearPadSelection,
    selectHoveredPad: hover.selectHoveredPad,
    syncPadPointer: hover.syncPadPointer,
    hoverJump: hover.hoverJump,
    beginGamepadDrag: drag.beginGamepadDrag,
    moveDragBy: drag.moveDragBy,
    gamepadTick(now: number) {
      const frame = openGamepadFrame(s, a, now)
      if (!frame) return
      if (!s().selectionRef.current) hover.steerUnselected(frame)
      else drag.steerSelected(frame)
    },
  }
}
