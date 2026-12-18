import { createPuzzleTableCamera } from './puzzleTableCamera.ts'
import { createPuzzleTablePan } from './puzzleTablePan.ts'
import { createPuzzleTablePieceDrag } from './puzzleTablePieceDrag.ts'
import { createPuzzleTableSnap } from './puzzleTableSnap.ts'
import type {
  PuzzleTableActions,
  PuzzleTableInputState,
} from './puzzleTableInputState.ts'

export type PuzzleTableDragPanActions = Pick<
  PuzzleTableActions,
  | 'present'
  | 'commitView'
  | 'playPoint'
  | 'publishPointer'
  | 'finishDrag'
  | 'rememberMembers'
  | 'beginSlide'
  | 'launchSnap'
  | 'pulsePieces'
  | 'twoThumbNow'
  | 'clearHandover'
  | 'syncHandover'
  | 'showCruiseStick'
  | 'cruiseStickView'
  | 'publishPanStick'
  | 'pokeStickPan'
  | 'stickPanTick'
  | 'lockHeldPiece'
  | 'endPan'
  | 'stopPan'
  | 'onViewportPointerDown'
  | 'onViewportPointerMove'
  | 'onViewportPointerMoveCapture'
  | 'onPointerDown'
  | 'onPointerMove'
  | 'moveDragTo'
  | 'moveDragToWorld'
>

export function createPuzzleTableDragPan(
  s: () => PuzzleTableInputState,
  a: () => PuzzleTableActions,
): PuzzleTableDragPanActions {
  return {
    ...createPuzzleTableCamera(s, a),
    ...createPuzzleTablePan(s, a),
    ...createPuzzleTablePieceDrag(s, a),
    ...createPuzzleTableSnap(s, a),
  }
}
