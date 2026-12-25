import {
  clockwiseTurns,
  normalizeTurns,
  turnVectorSmooth,
  wrapTurns,
  type Placement,
} from '../../../world/placement/index.ts'
import { allowsMotion } from './puzzleTableShared.ts'

/** One quarter turn, in milliseconds. */
export const TURN_QUARTER_MS = 180

export type TurnVisual = {
  x: number
  y: number
  turns: number
}

export type TurnAnim = {
  pivotId: string
  toTurns: number
  deltaTurns: number
  started: number
  duration: number
}

export function easeInOutTurn(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
}

export function turnAnimDone(anim: TurnAnim, now: number): boolean {
  return now - anim.started >= anim.duration
}

export function visualTurnPose(
  piece: Placement,
  pivot: Placement,
  anim: TurnAnim,
  cellW: number,
  cellH: number,
  now: number,
): TurnVisual {
  const t = Math.min(1, Math.max(0, (now - anim.started) / anim.duration))
  const remaining = anim.deltaTurns * (1 - easeInOutTurn(t))
  const pivotX = pivot.x + cellW / 2
  const pivotY = pivot.y + cellH / 2
  const swung = turnVectorSmooth(
    piece.x + cellW / 2 - pivotX,
    piece.y + cellH / 2 - pivotY,
    -remaining,
  )
  return {
    x: pivotX + swung.x - cellW / 2,
    y: pivotY + swung.y - cellH / 2,
    turns: wrapTurns(anim.toTurns - remaining),
  }
}

export function paintPlacements(
  placements: readonly Placement[],
  visuals: ReadonlyMap<string, TurnVisual>,
): Placement[] {
  if (visuals.size === 0) return placements as Placement[]
  return placements.map((piece) => {
    const visual = visuals.get(piece.id)
    if (!visual) return piece
    return { ...piece, x: visual.x, y: visual.y, rotation: visual.turns }
  })
}

/** Shortest signed quarter turns: +clockwise, −counter-clockwise. */
function directedTurns(from: number, to: number): number {
  const clockwise = clockwiseTurns(from, to)
  return clockwise > 2 ? clockwise - 4 : clockwise
}

function pivotForGroup(
  group: string,
  before: ReadonlyMap<string, Placement>,
  after: readonly Placement[],
): string | null {
  let fallback: string | null = null
  for (const piece of after) {
    if (piece.group !== group) continue
    fallback ??= piece.id
    const prev = before.get(piece.id)
    if (!prev) continue
    if (prev.x === piece.x && prev.y === piece.y) return piece.id
  }
  return fallback
}

/**
 * Start or retarget a visual turn when a piece's committed rotation changes.
 * The first board snapshot is left still so shuffled pieces appear already turned.
 */
export function syncTurnAnims(
  before: readonly Placement[],
  after: readonly Placement[],
  visuals: Map<string, TurnVisual>,
  anims: Map<string, TurnAnim>,
  cellW: number,
  cellH: number,
  now: number,
): boolean {
  if (before.length === 0) {
    anims.clear()
    visuals.clear()
    return false
  }
  if (!allowsMotion()) {
    const had = anims.size > 0 || visuals.size > 0
    anims.clear()
    visuals.clear()
    return had
  }
  const prevById = new Map(before.map((piece) => [piece.id, piece]))
  const nextById = new Map(after.map((piece) => [piece.id, piece]))
  const turnedGroups = new Set<string>()
  for (const piece of after) {
    const prev = prevById.get(piece.id)
    if (!prev) continue
    if (normalizeTurns(prev.rotation) !== normalizeTurns(piece.rotation)) {
      turnedGroups.add(piece.group)
    }
  }
  if (turnedGroups.size === 0) return false

  const pivotByGroup = new Map<string, string>()
  for (const group of turnedGroups) {
    const pivotId = pivotForGroup(group, prevById, after)
    if (pivotId) pivotByGroup.set(group, pivotId)
  }

  let changed = false
  for (const piece of after) {
    if (!turnedGroups.has(piece.group)) continue
    const prev = prevById.get(piece.id)
    const pivotId = pivotByGroup.get(piece.group)
    if (!prev || !pivotId) continue
    const pivot = nextById.get(pivotId)
    if (!pivot) continue
    const currentAnim = anims.get(piece.id)
    const prevPivot = currentAnim
      ? (prevById.get(currentAnim.pivotId) ?? prev)
      : prev
    const fromTurns = currentAnim
      ? visualTurnPose(prev, prevPivot, currentAnim, cellW, cellH, now).turns
      : wrapTurns(prev.rotation)
    const deltaTurns = directedTurns(fromTurns, piece.rotation)
    if (Math.abs(deltaTurns) < 1e-4) {
      anims.delete(piece.id)
      visuals.delete(piece.id)
      changed = true
      continue
    }
    const anim: TurnAnim = {
      pivotId,
      toTurns: wrapTurns(piece.rotation),
      deltaTurns,
      started: now,
      duration: TURN_QUARTER_MS * Math.abs(deltaTurns),
    }
    anims.set(piece.id, anim)
    visuals.set(piece.id, visualTurnPose(piece, pivot, anim, cellW, cellH, now))
    changed = true
  }
  return changed
}

export function stepTurnAnims(
  placements: readonly Placement[],
  anims: Map<string, TurnAnim>,
  visuals: Map<string, TurnVisual>,
  cellW: number,
  cellH: number,
  now: number,
): boolean {
  if (anims.size === 0) return false
  const byId = new Map(placements.map((piece) => [piece.id, piece]))
  for (const [id, anim] of anims) {
    const piece = byId.get(id)
    const pivot = byId.get(anim.pivotId)
    if (!piece || !pivot || turnAnimDone(anim, now)) {
      anims.delete(id)
      visuals.delete(id)
      continue
    }
    visuals.set(id, visualTurnPose(piece, pivot, anim, cellW, cellH, now))
  }
  return true
}
