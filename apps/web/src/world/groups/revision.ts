import type { Placement } from '../placement/types.ts'
import { dequantize, quantize } from '../motion/sender.ts'
import { idFromIndex, pieceIndex } from './layout.ts'

/**
 * Lowest live player id is the host. Every peer computes that from the same
 * heartbeats, so a host who leaves is replaced without a vote.
 *
 * Piece state is a lamport revision plus a hash of the quantized board.
 * Each piece carries its own revision. A higher revision wins that piece, so
 * two players can move different pieces and both moves survive. The host is
 * only the tie-break when the same piece was committed two ways at the same
 * revision. Peers that disagree ask for a snapshot, merge it, and store the
 * result in localStorage.
 */
export interface WorldClaim {
  playerId: string
  rev: number
  hash: number
}

export function electMaster(ids: readonly string[]): string | null {
  let best: string | null = null
  for (const id of ids) {
    if (best === null || id < best) best = id
  }
  return best
}

export function preferClaim(
  current: WorldClaim,
  incoming: WorldClaim,
  masterId: string | null,
): boolean {
  if (incoming.rev > current.rev) return true
  if (incoming.rev < current.rev) return false
  if (incoming.hash === current.hash) return false
  if (incoming.playerId === masterId && current.playerId !== masterId) {
    return true
  }
  if (current.playerId === masterId && incoming.playerId !== masterId) {
    return false
  }
  return incoming.playerId < current.playerId
}

export function hashEncoded(data: readonly number[]): number {
  let hash = 0x811c9dc5
  for (const value of data) {
    hash ^= value >>> 0
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

export interface StampedPlacement extends Placement {
  rev: number
}

export function quantizePlacements(
  placements: readonly Placement[],
): Placement[] {
  return placements.map((piece) => ({
    ...piece,
    x: dequantize(quantize(piece.x)),
    y: dequantize(quantize(piece.y)),
  }))
}

export function maxRev(placements: readonly StampedPlacement[]): number {
  let rev = 0
  for (const piece of placements) rev = Math.max(rev, piece.rev)
  return rev
}

export function stampMoved(
  previous: readonly StampedPlacement[],
  next: readonly Placement[],
  rev: number,
): StampedPlacement[] {
  const prior = new Map(previous.map((piece) => [piece.id, piece]))
  return next.map((piece) => {
    const prev = prior.get(piece.id)
    const moved =
      !prev ||
      prev.group !== piece.group ||
      quantize(prev.x) !== quantize(piece.x) ||
      quantize(prev.y) !== quantize(piece.y)
    return { ...piece, rev: moved ? rev : (prev?.rev ?? 0) }
  })
}

export function mergeWorld(
  local: readonly StampedPlacement[],
  incoming: readonly StampedPlacement[],
  localAuthor: string,
  incomingAuthor: string,
  masterId: string | null,
): { placements: StampedPlacement[]; authorId: string; changed: boolean } {
  const incomingById = new Map(incoming.map((piece) => [piece.id, piece]))
  let tookIncoming = false
  let tookLocal = false
  const placements = local.map((piece) => {
    const other = incomingById.get(piece.id)
    if (!other) return piece
    const choice = preferPiece(
      piece,
      other,
      localAuthor,
      incomingAuthor,
      masterId,
    )
    if (choice === 'incoming') {
      tookIncoming = true
      return other
    }
    if (choice === 'local') tookLocal = true
    return piece
  })
  return {
    placements,
    authorId: mergedAuthor(
      localAuthor,
      incomingAuthor,
      masterId,
      tookIncoming,
      tookLocal,
    ),
    changed: tookIncoming,
  }
}

function preferPiece(
  local: StampedPlacement,
  incoming: StampedPlacement,
  localAuthor: string,
  incomingAuthor: string,
  masterId: string | null,
): 'local' | 'incoming' | 'same' {
  if (incoming.rev > local.rev) return 'incoming'
  if (incoming.rev < local.rev) return 'local'
  if (
    local.group === incoming.group &&
    quantize(local.x) === quantize(incoming.x) &&
    quantize(local.y) === quantize(incoming.y)
  ) {
    return 'same'
  }
  if (incomingAuthor === masterId && localAuthor !== masterId) return 'incoming'
  if (localAuthor === masterId && incomingAuthor !== masterId) return 'local'
  return incomingAuthor < localAuthor ? 'incoming' : 'local'
}

function mergedAuthor(
  localAuthor: string,
  incomingAuthor: string,
  masterId: string | null,
  tookIncoming: boolean,
  tookLocal: boolean,
): string {
  if (localAuthor === masterId || incomingAuthor === masterId) {
    return masterId ?? localAuthor
  }
  if (tookIncoming && !tookLocal) return incomingAuthor
  if (tookLocal && !tookIncoming) return localAuthor
  return localAuthor < incomingAuthor ? localAuthor : incomingAuthor
}

export function encodePlacements(
  placements: readonly StampedPlacement[],
  cols: number,
  rows: number,
): number[] | null {
  const sorted = sortByIndex(placements, cols, rows)
  if (!sorted) return null
  const data: number[] = []
  for (const piece of sorted) {
    const group = pieceIndex(piece.group, cols, rows)
    const x = quantize(piece.x)
    const y = quantize(piece.y)
    if (group === null || !fitsQuanta(x) || !fitsQuanta(y)) return null
    if (!Number.isInteger(piece.rev) || piece.rev < 0) return null
    data.push(x, y, group, piece.rev)
  }
  return data
}

export function decodePlacements(
  data: readonly number[],
  template: readonly Placement[],
  cols: number,
  rows: number,
): StampedPlacement[] | null {
  const sorted = sortByIndex(template, cols, rows)
  if (!sorted || data.length !== sorted.length * 4) return null
  const count = cols * rows
  const placements: StampedPlacement[] = []
  for (let index = 0; index < sorted.length; index += 1) {
    const piece = sorted[index]
    const x = data[index * 4]
    const y = data[index * 4 + 1]
    const groupIndex = data[index * 4 + 2]
    const rev = data[index * 4 + 3]
    if (
      !piece ||
      x === undefined ||
      y === undefined ||
      groupIndex === undefined ||
      rev === undefined
    ) {
      return null
    }
    if (!fitsQuanta(x) || !fitsQuanta(y)) return null
    if (
      !Number.isInteger(groupIndex) ||
      groupIndex < 0 ||
      groupIndex >= count
    ) {
      return null
    }
    if (!Number.isInteger(rev) || rev < 0 || rev > 1_000_000_000) return null
    placements.push({
      ...piece,
      x: dequantize(x),
      y: dequantize(y),
      group: idFromIndex(groupIndex, cols),
      rev,
    })
  }
  return placements
}

function sortByIndex<T extends Placement>(
  placements: readonly T[],
  cols: number,
  rows: number,
): T[] | null {
  const sorted: T[] = []
  for (const piece of placements) {
    if (pieceIndex(piece.id, cols, rows) === null) return null
    sorted.push(piece)
  }
  sorted.sort((left, right) => {
    const a = pieceIndex(left.id, cols, rows) ?? 0
    const b = pieceIndex(right.id, cols, rows) ?? 0
    return a - b
  })
  for (let index = 0; index < sorted.length; index += 1) {
    const piece = sorted[index]
    if (!piece || pieceIndex(piece.id, cols, rows) !== index) return null
  }
  return sorted
}

function fitsQuanta(value: number): boolean {
  return Number.isInteger(value) && Math.abs(value) < 2_000_000
}
