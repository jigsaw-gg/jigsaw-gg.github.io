import { grabOffsetTrustworthy } from '../grabPresentation.ts'
import { idFromIndex, pieceIndex } from '../groups/index.ts'
import type {
  CursorTarget,
  RemoteHeld,
  RemotePresentationPhase,
} from '../models.ts'
import type { Placement } from '../placement/index.ts'
import type { TickHolding, TickPlayerPose } from '../remoteFromTick/index.ts'

/**
 * Wire → paint with no ingress gates, smoothers, or presentation prediction.
 * Server relay profile is responsible for pose truth on each tick.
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
    nextCursors.set(pose.playerId, {
      x: pose.cursor.x,
      y: pose.cursor.y,
      hide: pose.cursor.hide,
      vx: pose.cursor.vx,
      vy: pose.cursor.vy,
      ax: pose.cursor.ax,
      ay: pose.cursor.ay,
      wireAtMs: input.nowMs,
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
    if (
      heldPacket &&
      cursorPacket &&
      !cursorPacket.hide &&
      !heldPacket.hide &&
      grabOffsetTrustworthy(heldPacket, cursorPacket)
    ) {
      offsetX = heldPacket.x - cursorPacket.x
      offsetY = heldPacket.y - cursorPacket.y
    } else if (
      prev &&
      heldPacket &&
      cursorPacket &&
      !cursorPacket.hide &&
      !heldPacket.hide
    ) {
      offsetX = heldPacket.x - cursorPacket.x
      offsetY = heldPacket.y - cursorPacket.y
    }

    nextHeld.set(playerId, {
      anchorId,
      group: idFromIndex(groupId, input.cols),
      members,
      offsetX,
      offsetY,
    })
    input.presentation.set(playerId, { kind: 'holding' })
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
