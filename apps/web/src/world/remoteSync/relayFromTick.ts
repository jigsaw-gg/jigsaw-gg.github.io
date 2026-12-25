import { grabOffsetTrustworthy } from '../grabPresentation.ts'
import { idFromIndex, pieceIndex } from '../groups/index.ts'
import {
  emitRelayPosePairDiag,
  type RelayPairMode,
} from './relayPosePairDiag.ts'
import {
  extendCursorHistory,
  matchHeldToCursor,
  OFFSET_PENDING_FALLBACK_MS,
} from './posePair.ts'
import type {
  CursorTarget,
  RemoteHeld,
  RemotePresentationPhase,
} from '../models.ts'
import { normalizeTurns } from '../placement/rotation.ts'
import type { Placement } from '../placement/index.ts'
import type { TickHolding, TickPlayerPose } from '../remoteFromTick/index.ts'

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

    const restingAnchor = input.resting.find((piece) => piece.id === anchorId)
    nextHeld.set(playerId, {
      anchorId,
      group: idFromIndex(groupId, input.cols),
      members,
      offsetX,
      offsetY,
      offsetLocked,
      rotation: holding
        ? normalizeTurns(holding.rotation)
        : (prev?.rotation ?? restingAnchor?.rotation ?? 0),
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
