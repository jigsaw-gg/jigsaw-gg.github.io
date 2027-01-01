import {
  nearIncludes,
  type NearPair,
  type Placement,
} from '../../../world/placement/index.ts'
import { pieceAtPoint, type PieceShape } from './cheatNeighbors.ts'

const CHEAT_CHROME =
  '.play-dev-toggles, .play-mode__leave, .play-mode__save, .play-mode__fullscreen, .gamepad-help, .play-mini-buttons, .play-settings, .play-sound, .play-roster, .play-untangle, .play-fix-edge, .untangle-vote, .untangle-vote-banner, .untangle-result, .release-hold-prompt, .table-background, .play-hidden-arrows'

/** True when the pointer is over the board, including through a piece canvas. */
export function cheatPointerOverBoard(
  clientX: number,
  clientY: number,
): boolean {
  const stack = document.elementsFromPoint(clientX, clientY)
  for (const el of stack) {
    if (!(el instanceof Element)) continue
    if (el.closest(CHEAT_CHROME)) return false
    if (el.closest('.play-world')) return true
  }
  return false
}

export function cheatHoverPieceId(input: {
  clientX: number
  clientY: number
  viewport: HTMLElement
  camera: { x: number; y: number; zoom: number }
  placements: readonly Placement[]
  offsets: ReadonlyMap<string, { x: number; y: number }>
  cheatShapes: ReadonlyMap<string, PieceShape>
  cellW: number
  cellH: number
  dragging: string | undefined
  frontGroup: string | null
  raisedGroups: readonly string[]
  near: NearPair | null
  cheatPaintOrder: readonly string[]
}): string | null {
  const rect = input.viewport.getBoundingClientRect()
  const worldX =
    (input.clientX - rect.left - input.camera.x) / input.camera.zoom
  const worldY = (input.clientY - rect.top - input.camera.y) / input.camera.zoom
  return pieceAtPoint(
    worldX,
    worldY,
    input.placements,
    input.offsets,
    input.cheatShapes,
    input.cellW,
    input.cellH,
    (id) => {
      const placement = input.placements.find((piece) => piece.id === id)
      if (!placement) return 0
      if (
        placement.group === input.dragging ||
        placement.group === input.frontGroup ||
        input.raisedGroups.includes(placement.group)
      ) {
        return 3
      }
      if (nearIncludes(input.near, placement.id)) {
        return 2
      }
      return 1
    },
    input.cheatPaintOrder,
  )
}
