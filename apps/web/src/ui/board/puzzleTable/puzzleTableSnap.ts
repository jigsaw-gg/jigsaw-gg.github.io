import { GAMEPAD_POINTER } from '../../../input/dualshock.ts'
import { event as otelEvent } from '../../../otel/index.ts'
import {
  approachLimits,
  clampGroup,
  moveGroup,
  pullToNeighbors,
  type Placement,
} from '../../../world/placement/index.ts'
import { hapticImpact } from '../../../telegram/webApp.ts'
import { allowsMotion, settleSlide, slideResting } from './puzzleTableShared.ts'
import type {
  PuzzleTableActions,
  PuzzleTableInputState,
} from './puzzleTableInputState.ts'

export type PuzzleTableSnapActions = Pick<
  PuzzleTableActions,
  'beginSlide' | 'launchSnap' | 'pulsePieces' | 'moveDragToWorld'
>

export function createPuzzleTableSnap(
  s: () => PuzzleTableInputState,
  a: () => PuzzleTableActions,
): PuzzleTableSnapActions {
  function beginSlide() {
    if (s().slideFrameRef.current) return
    let last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(0.034, (now - last) / 1000)
      last = now
      const map = s().offsetsRef.current
      for (const [id, body] of map) {
        settleSlide(body, dt)
        if (slideResting(body)) map.delete(id)
      }
      s().setOffsets(new Map(map))
      if (map.size === 0) {
        s().slideFrameRef.current = 0
        return
      }
      s().slideFrameRef.current = requestAnimationFrame(tick)
    }
    s().slideFrameRef.current = requestAnimationFrame(tick)
  }

  function launchSnap(before: Placement[], after: Placement[]) {
    if (!allowsMotion()) return
    const afterById = new Map(after.map((piece) => [piece.id, piece]))
    let nudged = false
    for (const piece of before) {
      const next = afterById.get(piece.id)
      if (!next) continue
      const dx = piece.x - next.x
      const dy = piece.y - next.y
      if (Math.hypot(dx, dy) < 0.2) continue
      const body = s().offsetsRef.current.get(piece.id) ?? {
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
      }
      body.x += dx
      body.y += dy
      s().offsetsRef.current.set(piece.id, body)
      nudged = true
    }
    if (!nudged) return
    s().setOffsets(new Map(s().offsetsRef.current))
    beginSlide()
  }

  function pulsePieces(ids: readonly string[]) {
    if (ids.length === 0) return
    s().setPulses((current) => {
      const next = new Map(current)
      for (const id of ids) next.set(id, (next.get(id) ?? 0) + 1)
      return next
    })
  }

  function moveDragToWorld(rawX: number, rawY: number, scale: number): boolean {
    const drag = s().dragRef.current
    if (!drag) return false
    const clamped = clampGroup(
      s().placementsRef.current,
      drag.group,
      drag.id,
      rawX,
      rawY,
      s().layout.cellW,
      s().layout.cellH,
      s().layout.pad,
      s().area,
    )
    const moved = moveGroup(
      s().placementsRef.current,
      drag.group,
      drag.id,
      clamped.x,
      clamped.y,
    )
    const limits = approachLimits(
      Math.min(s().layout.cellW, s().layout.cellH),
      scale,
    )
    const fixedGroup = s().fixedGroupRef.current
    const result = pullToNeighbors(
      moved,
      drag.group,
      s().layout.cellW,
      s().layout.cellH,
      limits.highlight,
      limits.snap,
      fixedGroup,
    )
    const parked = result.placements.find((piece) => piece.id === drag.id)
    // Snap adopts the neighbor group id; clamp/move must use that id.
    const liveGroup = parked?.group ?? drag.group
    if (result.snapped) drag.group = liveGroup
    // Clamping the joined group would move the locked edge with the piece
    // that just attached to it.
    const held =
      parked && liveGroup !== fixedGroup
        ? clampGroup(
            result.placements,
            liveGroup,
            drag.id,
            parked.x,
            parked.y,
            s().layout.cellW,
            s().layout.cellH,
            s().layout.pad,
            s().area,
          )
        : null
    const placements = held
      ? moveGroup(result.placements, liveGroup, drag.id, held.x, held.y)
      : result.placements
    const anchor = placements.find((piece) => piece.id === drag.id)
    if (result.snapped && anchor) {
      otelEvent('piece-logic', 'puzzle_snap', {
        pieceId: drag.id,
        group: anchor.group,
      })
      drag.group = anchor.group
    }
    s().placementsRef.current = placements
    a().rememberMembers(drag)
    s().setPlacements(placements)
    s().setFrontGroup(drag.group)
    if (result.snapped) {
      hapticImpact('medium')
      launchSnap(moved, placements)
      pulsePieces(result.joinedIds)
      s().onDrag(placements, drag.id)
      if (drag.pointerId === GAMEPAD_POINTER) {
        s().padGroupRef.current = drag.group
        s().setPadGroup(drag.group)
        s().setNear(null)
        return false
      }
      a().finishDrag(true)
      return true
    }
    s().setNear(result.near)
    s().onDrag(placements, drag.id)
    return false
  }

  return {
    beginSlide,
    launchSnap,
    pulsePieces,
    moveDragToWorld,
  }
}
