import { isDevModeEnabled } from '../../../core/devMode.ts'
import {
  PAN_SPEED_PX,
  POINTER_SPEED_PX,
  groupAtWorld,
  groupScreenCenter,
  groupWorldBounds,
  pickGroupInDirection,
  type PadDirection,
} from '../../../input/gamepadView.ts'
import type { GamepadSteerFrame } from './puzzleTableGamepadFrame.ts'
import type {
  PuzzleTableActions,
  PuzzleTableInputState,
} from './puzzleTableInputState.ts'

export function createPuzzleTablePadAim(
  s: () => PuzzleTableInputState,
  a: () => PuzzleTableActions,
) {
  /** Move the hover pointer onto a group in a screen direction (D-pad). */
  function hoverJump(
    direction: PadDirection,
    size: { width: number; height: number },
  ): void {
    const follow = s().followRef.current
    const current = s().padHoverRef.current
    const from = (current
      ? groupScreenCenter(
          s().placementsRef.current,
          current,
          s().layout.cellW,
          s().layout.cellH,
          follow,
        )
      : null) ??
      s().padPointerRef.current ?? {
        x: size.width / 2,
        y: size.height / 2,
      }
    const next = pickGroupInDirection(
      s().placementsRef.current,
      s().layout.cellW,
      s().layout.cellH,
      follow,
      from,
      current,
      direction,
    )
    if (!next) return
    const placement = s().placementsRef.current.find(
      (piece) => piece.id === next.id,
    )
    if (!placement) return
    a().revealGroup(next.group)
    const camera = s().followRef.current
    const zoom = camera.zoom > 0 ? camera.zoom : 1
    const bounds = groupWorldBounds(
      s().placementsRef.current,
      next.group,
      s().layout.cellW,
      s().layout.cellH,
    )
    const worldX = bounds
      ? (bounds.minX + bounds.maxX) / 2
      : placement.x + s().layout.cellW / 2
    const worldY = bounds
      ? (bounds.minY + bounds.maxY) / 2
      : placement.y + s().layout.cellH / 2
    a().syncPadPointer(
      {
        x: Math.min(size.width, Math.max(0, worldX * zoom + camera.x)),
        y: Math.min(size.height, Math.max(0, worldY * zoom + camera.y)),
      },
      next.group,
      next.id,
    )
    if (isDevModeEnabled()) {
      console.log(`gamepad board: hover ${direction} → group=${next.group}`)
    }
  }

  function steerUnselected(frame: GamepadSteerFrame) {
    let follow = frame.follow
    s().interestRef.current = { x: 0, y: 0 }
    if (frame.rightX !== 0 || frame.rightY !== 0) {
      follow = {
        ...follow,
        x: follow.x - frame.rightX * PAN_SPEED_PX * frame.dt,
        y: follow.y - frame.rightY * PAN_SPEED_PX * frame.dt,
      }
    }
    if (frame.dpadDirection) {
      hoverJump(frame.dpadDirection, frame.size)
      follow = s().followRef.current
    } else {
      let pointer = s().padPointerRef.current
      if (!pointer) {
        pointer = { x: frame.size.width / 2, y: frame.size.height / 2 }
      }
      pointer = {
        x: Math.min(
          frame.size.width,
          Math.max(0, pointer.x + frame.leftX * POINTER_SPEED_PX * frame.dt),
        ),
        y: Math.min(
          frame.size.height,
          Math.max(0, pointer.y + frame.leftY * POINTER_SPEED_PX * frame.dt),
        ),
      }
      const shownZoom = follow.zoom > 0 ? follow.zoom : 1
      const worldX = (pointer.x - follow.x) / shownZoom
      const worldY = (pointer.y - follow.y) / shownZoom
      const hit = groupAtWorld(
        s().placementsRef.current,
        worldX,
        worldY,
        s().layout.cellW,
        s().layout.cellH,
        s().padHoverRef.current,
      )
      a().syncPadPointer(pointer, hit?.group ?? null, hit?.id ?? null)
    }
    const hoverPick = s().padHoverIdRef.current
    if (frame.l1Edge && hoverPick) {
      a().selectHoveredPad(hoverPick)
    }
    s().followRef.current = follow
    if (
      follow.zoom !== s().viewRef.current.zoom ||
      follow.x !== s().viewRef.current.x ||
      follow.y !== s().viewRef.current.y
    ) {
      s().userAdjustedRef.current = true
      s().viewRef.current = follow
      s().setView(follow)
    }
  }

  return { hoverJump, steerUnselected }
}
