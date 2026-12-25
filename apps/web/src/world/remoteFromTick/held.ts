import { grabOffsetTrustworthy } from '../grabPresentation.ts'
import { idFromIndex, pieceIndex } from '../groups/layout.ts'
import type { RemoteHeld } from '../models.ts'
import { normalizeTurns } from '../placement/rotation.ts'
import {
  emitRelayPosePairDiag,
  type RelayPairMode,
} from '../remoteSync/relayPosePairDiag.ts'
import {
  matchHeldToCursor,
  OFFSET_PENDING_FALLBACK_MS,
} from '../remoteSync/posePair.ts'
import type { RemoteTickInput } from './types.ts'

export function syncRemoteHeld(
  input: RemoteTickInput,
): Map<string, RemoteHeld> {
  const holdingsByPlayer = new Map(
    input.holdings.map((h) => [h.playerId, h] as const),
  )
  const posesByPlayer = new Map(
    input.players.map((pose) => [pose.playerId, pose] as const),
  )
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
    const existingPhase = input.presentation.get(playerId)
    const pendingSince =
      existingPhase?.kind === 'offset_pending'
        ? existingPhase.sinceMs
        : (input.nowMs ?? 0)
    const waitedMs = (input.nowMs ?? 0) - pendingSince

    let offsetX = prev?.offsetX ?? 0
    let offsetY = prev?.offsetY ?? 0
    let offsetLocked = prev?.offsetLocked === true
    const pairVisible = Boolean(
      heldPacket && cursorPacket && !cursorPacket.hide && !heldPacket.hide,
    )
    let pairMode: RelayPairMode = offsetLocked ? 'locked' : 'wait'
    let pairSkewMs: number | undefined
    if (!offsetLocked && pairVisible && heldPacket && cursorPacket && pose) {
      const matched = matchHeldToCursor({
        samples: (input.liveCursors ?? input.prevCursors).get(playerId)
          ?.samples,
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
    const trustworthy = Boolean(
      pairVisible &&
      heldPacket &&
      cursorPacket &&
      grabOffsetTrustworthy(heldPacket, cursorPacket),
    )

    if (pairVisible && heldPacket && cursorPacket) {
      emitRelayPosePairDiag({
        sessionId: input.sessionId,
        syncProfile: 'repaired',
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
      input.presentation.set(playerId, { kind: 'tracking' })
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

  return nextHeld
}
