import { grabOffsetTrustworthy } from '../grabPresentation.ts'
import { idFromIndex, pieceIndex } from '../groups/layout.ts'
import type { RemoteHeld } from '../models.ts'
import { emitRelayPosePairDiag } from '../remoteSync/relayPosePairDiag.ts'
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
    const approach =
      existingPhase?.kind === 'approaching_grab' ? existingPhase : null

    let offsetX = prev?.offsetX ?? 0
    let offsetY = prev?.offsetY ?? 0
    let offsetReady = approach?.offsetReady ?? false

    const trustOffset =
      heldPacket &&
      cursorPacket &&
      grabOffsetTrustworthy(heldPacket, cursorPacket)

    const holdingPhase =
      existingPhase?.kind === 'holding' ||
      input.presentation.get(playerId)?.kind === 'holding'

    if (holdingPhase && prev) {
      offsetX = prev.offsetX
      offsetY = prev.offsetY
    } else if (trustOffset) {
      offsetX = heldPacket.x - cursorPacket.x
      offsetY = heldPacket.y - cursorPacket.y
      offsetReady = true
    } else if (approach) {
      offsetX = approach.offsetX
      offsetY = approach.offsetY
    } else if (
      input.prevHeld.has(playerId) &&
      heldPacket &&
      cursorPacket &&
      !cursorPacket.hide &&
      !heldPacket.hide
    ) {
      offsetX = heldPacket.x - cursorPacket.x
      offsetY = heldPacket.y - cursorPacket.y
    } else if (!input.prevHeld.has(playerId)) {
      offsetX = 0
      offsetY = 0
      offsetReady = false
    }

    if (heldPacket && cursorPacket && !cursorPacket.hide && !heldPacket.hide) {
      const offsetLocked = Boolean(holdingPhase && prev)
      const pairSkewMs =
        pose?.cursorClientTimeMs != null && pose.heldClientTimeMs != null
          ? pose.heldClientTimeMs - pose.cursorClientTimeMs
          : undefined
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
        trustworthy: Boolean(trustOffset),
        appliedOffsetX: offsetX,
        appliedOffsetY: offsetY,
        offsetLocked,
        offsetJustLocked: offsetLocked && existingPhase?.kind !== 'holding',
        pairMode: offsetLocked ? 'locked' : 'wait',
        pairSkewMs,
      })
    }

    nextHeld.set(playerId, {
      anchorId,
      group: idFromIndex(groupId, input.cols),
      members,
      offsetX,
      offsetY,
    })
    if (approach) {
      input.presentation.set(playerId, {
        ...approach,
        offsetX,
        offsetY,
        offsetReady,
      })
    } else if (
      input.prevHeld.has(playerId) &&
      input.presentation.get(playerId)?.kind === 'holding'
    ) {
      input.presentation.set(playerId, { kind: 'holding' })
    } else {
      input.presentation.set(playerId, {
        kind: 'approaching_grab',
        anchorId,
        members: [...members],
        offsetX,
        offsetY,
        offsetReady,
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
