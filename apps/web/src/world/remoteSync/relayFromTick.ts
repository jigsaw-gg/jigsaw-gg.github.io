import { grabOffsetTrustworthy } from '../grabPresentation.ts'
import { idFromIndex, pieceIndex } from '../groups/index.ts'
import {
  emitRelayPosePairDiag,
  type RelayPairMode,
} from './relayPosePairDiag.ts'
import type { MotionPacket } from '../motion/index.ts'
import type {
  CursorTarget,
  RemoteHeld,
  RemotePresentationPhase,
} from '../models.ts'
import type { Placement } from '../placement/index.ts'
import type { TickHolding, TickPlayerPose } from '../remoteFromTick/index.ts'

/** Drop cursor knots older than this when pairing a held sample. */
const CURSOR_HISTORY_MS = 400
const CURSOR_HISTORY_MAX = 16
/** Lerp across cursor knots at most this far apart. */
const MAX_BRACKET_MS = 160
/** Rewind/advance the latest cursor by at most this much before the offset locks. */
const REWIND_MAX_MS = 48
/** After this, accept a wider rewind so the piece does not stay on the board. */
const OFFSET_PENDING_FALLBACK_MS = 180
const FALLBACK_REWIND_MS = 120

type CursorStamp = { x: number; y: number; t: number }

/**
 * Wire cursors pass through. The grab offset is the held anchor minus the
 * cursor at that same mover-clock instant, then frozen for the hold. A pose
 * that pairs a newer cursor with an older piece must not become the glue.
 */
export function applyRelayRemoteTickMaps(input: {
  localPlayerId: string
  cols: number
  rows: number
  resting: readonly Placement[]
  players: readonly TickPlayerPose[]
  holdings: readonly TickHolding[]
  prevCursors: ReadonlyMap<string, CursorTarget>
  prevHeld: ReadonlyMap<string, RemoteHeld>
  presentation: Map<string, RemotePresentationPhase>
  nowMs?: number
  sessionId?: string
}): {
  nextCursors: Map<string, CursorTarget>
  nextHeld: Map<string, RemoteHeld>
} {
  const holdingsByPlayer = new Map(
    input.holdings.map((h) => [h.playerId, h] as const),
  )
  const posesByPlayer = new Map(
    input.players.map((pose) => [pose.playerId, pose] as const),
  )
  const nextCursors = new Map(input.prevCursors)

  for (const pose of input.players) {
    if (pose.playerId === input.localPlayerId) continue
    if (!pose.cursor) continue
    const prevCursor = input.prevCursors.get(pose.playerId)
    nextCursors.set(pose.playerId, {
      x: pose.cursor.x,
      y: pose.cursor.y,
      hide: pose.cursor.hide,
      vx: pose.cursor.vx,
      vy: pose.cursor.vy,
      ax: pose.cursor.ax,
      ay: pose.cursor.ay,
      wireAtMs: input.nowMs,
      samples: extendCursorHistory(
        prevCursor?.samples,
        pose.cursor,
        pose.cursorClientTimeMs,
      ),
    })
  }

  const heldCandidates = new Set<string>()
  for (const playerId of holdingsByPlayer.keys()) heldCandidates.add(playerId)
  for (const pose of input.players) {
    if (pose.held && !pose.held.hide) heldCandidates.add(pose.playerId)
  }

  const nextHeld = new Map<string, RemoteHeld>()
  for (const playerId of heldCandidates) {
    if (playerId === input.localPlayerId) continue
    const pose = posesByPlayer.get(playerId)
    const holding = holdingsByPlayer.get(playerId)
    const prev = input.prevHeld.get(playerId)
    if (pose?.held?.hide) {
      if (holding && prev) nextHeld.set(playerId, { ...prev })
      continue
    }
    const memberIndices =
      pose && pose.heldMemberIndices.length > 0
        ? pose.heldMemberIndices
        : holding && holding.memberPieceIndices.length > 0
          ? holding.memberPieceIndices
          : null
    const members = memberIndices
      ? memberIndices.map((i) => idFromIndex(i, input.cols))
      : (prev?.members ?? [])
    if (members.length === 0) continue
    const anchorIndex =
      pose && pose.held
        ? pose.heldAnchorPieceIndex
        : (holding?.anchorPieceIndex ??
          pieceIndex(prev?.anchorId ?? '', input.cols, input.rows))
    const groupId =
      pose && pose.held
        ? pose.heldGroupId
        : (holding?.groupId ??
          pieceIndex(prev?.group ?? '', input.cols, input.rows))
    if (anchorIndex === null || groupId === null) continue

    const cursorPacket = pose?.cursor
    const heldPacket = pose?.held && !pose.held.hide ? pose.held : null
    const anchorId = idFromIndex(anchorIndex, input.cols)

    let offsetX = prev?.offsetX ?? 0
    let offsetY = prev?.offsetY ?? 0
    let offsetLocked = prev?.offsetLocked === true
    const pairVisible = Boolean(
      heldPacket && cursorPacket && !cursorPacket.hide && !heldPacket.hide,
    )
    const pendingPhase = input.presentation.get(playerId)
    const pendingSince =
      pendingPhase?.kind === 'offset_pending'
        ? pendingPhase.sinceMs
        : (input.nowMs ?? 0)
    const waitedMs = (input.nowMs ?? 0) - pendingSince
    let pairMode: RelayPairMode = offsetLocked ? 'locked' : 'wait'
    let pairSkewMs: number | undefined
    if (!offsetLocked && pairVisible && heldPacket && cursorPacket && pose) {
      const matched = matchHeldToCursor({
        samples: nextCursors.get(playerId)?.samples,
        heldT: pose.heldClientTimeMs,
        cursorT: pose.cursorClientTimeMs,
        cursor: cursorPacket,
        held: heldPacket,
        allowLoose: waitedMs >= OFFSET_PENDING_FALLBACK_MS,
      })
      if (matched) {
        offsetX = heldPacket.x - matched.x
        offsetY = heldPacket.y - matched.y
        offsetLocked = true
        pairMode = matched.mode
        pairSkewMs = matched.skewMs
      }
    }
    const offsetJustLocked = prev?.offsetLocked !== true && offsetLocked
    const trustworthy =
      pairVisible &&
      heldPacket != null &&
      cursorPacket != null &&
      grabOffsetTrustworthy(heldPacket, cursorPacket)

    if (pairVisible && heldPacket && cursorPacket) {
      emitRelayPosePairDiag({
        sessionId: input.sessionId,
        playerId,
        anchorId,
        prev,
        prevCursor: input.prevCursors.get(playerId),
        cursor: cursorPacket,
        held: heldPacket,
        cursorClientTimeMs: pose?.cursorClientTimeMs,
        heldClientTimeMs: pose?.heldClientTimeMs,
        trustworthy,
        appliedOffsetX: offsetX,
        appliedOffsetY: offsetY,
        offsetLocked,
        offsetJustLocked,
        pairMode,
        pairSkewMs,
        syncProfile: 'relay',
      })
    }

    nextHeld.set(playerId, {
      anchorId,
      group: idFromIndex(groupId, input.cols),
      members,
      offsetX,
      offsetY,
      offsetLocked,
    })
    if (offsetLocked) {
      input.presentation.set(playerId, { kind: 'holding' })
    } else {
      input.presentation.set(playerId, {
        kind: 'offset_pending',
        sinceMs: pendingSince,
      })
    }
  }

  for (const [playerId, prev] of input.prevHeld) {
    if (playerId === input.localPlayerId || nextHeld.has(playerId)) continue
    if (!input.resting.find((p) => p.id === prev.anchorId)) {
      input.presentation.delete(playerId)
      continue
    }
    input.presentation.set(playerId, {
      kind: 'settling',
      anchorId: prev.anchorId,
      members: [...prev.members],
      offsetX: prev.offsetX,
      offsetY: prev.offsetY,
    })
  }

  for (const pose of input.players) {
    if (pose.playerId === input.localPlayerId) continue
    if (nextHeld.has(pose.playerId)) continue
    if (input.presentation.get(pose.playerId)?.kind === 'settling') continue
    input.presentation.delete(pose.playerId)
  }

  return { nextCursors, nextHeld }
}

function extendCursorHistory(
  prev: readonly CursorStamp[] | undefined,
  cursor: MotionPacket,
  clientTimeMs: number | undefined,
): readonly CursorStamp[] {
  if (cursor.hide) return []
  const prior = prev ?? []
  const t = clientTimeMs
  if (t == null || t <= 0) return prior
  const last = prior[prior.length - 1]
  if (last && (last.t === t || t < last.t)) return prior
  const next = [...prior, { x: cursor.x, y: cursor.y, t }]
  const cutoff = t - CURSOR_HISTORY_MS
  const trimmed = next.filter((sample) => sample.t >= cutoff)
  return trimmed.length > CURSOR_HISTORY_MAX
    ? trimmed.slice(-CURSOR_HISTORY_MAX)
    : trimmed
}

/**
 * Cursor position at the held sample's mover clock.
 * Prefers a lerp through stored knots; otherwise rewinds the latest cursor
 * by its own velocity for a short skew.
 */
function matchHeldToCursor(input: {
  samples: readonly CursorStamp[] | undefined
  heldT: number | undefined
  cursorT: number | undefined
  cursor: MotionPacket
  held: MotionPacket
  allowLoose: boolean
}): { x: number; y: number; mode: RelayPairMode; skewMs: number } | null {
  const heldT = input.heldT
  if (heldT == null || heldT <= 0) return null
  const samples = input.samples ?? []
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i]
    const b = samples[i + 1]
    if (!a || !b || heldT < a.t || heldT > b.t) continue
    const span = b.t - a.t
    if (span > MAX_BRACKET_MS) continue
    const u = span <= 0 ? 0 : (heldT - a.t) / span
    const x = a.x + (b.x - a.x) * u
    const y = a.y + (b.y - a.y) * u
    if (!sameInstantGrab(input.held, input.cursor, x, y)) return null
    return { x, y, mode: 'lerp', skewMs: 0 }
  }
  const only = samples.length === 1 ? samples[0] : undefined
  if (only && Math.abs(only.t - heldT) <= 8) {
    if (!sameInstantGrab(input.held, input.cursor, only.x, only.y)) return null
    return { x: only.x, y: only.y, mode: 'lerp', skewMs: only.t - heldT }
  }

  const cursorT = input.cursorT
  if (cursorT == null || cursorT <= 0) return null
  const skewMs = heldT - cursorT
  const limit = input.allowLoose ? FALLBACK_REWIND_MS : REWIND_MAX_MS
  if (Math.abs(skewMs) > limit) return null
  const dt = skewMs / 1000
  const x = input.cursor.x + input.cursor.vx * dt
  const y = input.cursor.y + input.cursor.vy * dt
  if (!sameInstantGrab(input.held, input.cursor, x, y)) return null
  return {
    x,
    y,
    mode:
      input.allowLoose && Math.abs(skewMs) > REWIND_MAX_MS
        ? 'fallback'
        : 'rewind',
    skewMs,
  }
}

function sameInstantGrab(
  held: MotionPacket,
  cursor: MotionPacket,
  x: number,
  y: number,
): boolean {
  return grabOffsetTrustworthy(held, { ...cursor, x, y })
}
