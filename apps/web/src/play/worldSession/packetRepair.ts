import { isDevModeEnabled } from '../../core/devMode.ts'
import type {
  MissingUpdates,
  PlayerPose,
  PoseFanout,
} from '../../network/gen/game_pb.ts'
import type { PoseDatagramWire } from '../../network/syncTypes.ts'
import { getServerSessionElapsedMs } from '../../otel/index.ts'
import {
  WorldPacketRepair,
  type PoseRepair,
} from '../../network/posePackets.ts'
import { emitRemoteReleaseTickEdges } from '../../world/presentationOtel.ts'
import { recordRecoveredWireCursors } from '../../world/wireTraceBuffer.ts'
import { tickPlayers } from './playerPackets.ts'
import { noteAppliedPlayerPoses } from './poseIngress.ts'
import type { WorldRun } from './runtime.ts'

export function startPosePacketRepair(run: WorldRun): WorldPacketRepair {
  return new WorldPacketRepair({
    gameId: run.sessionId,
    playerId: run.playerRef.current.id,
    send: (req) => run.session.sendMissingUpdates(req),
    onRepair: (repair) => applyPoseRepair(run, repair),
  })
}

export function onMissingUpdates(run: WorldRun, reply: MissingUpdates): void {
  run.packetRepair?.takeReply(reply)
}

export function onPoseFanout(
  run: WorldRun,
  fanout: PoseFanout,
  wire?: PoseDatagramWire,
): void {
  const packetId = fanout.packetId
  const ready = Boolean(run.builtRef.current && run.restingRef.current)
  if (packetId > 0n) run.packetRepair?.observe(packetId)
  if (!ready) return
  if (
    packetId <= 0n &&
    run.lastPoseTickId >= 0n &&
    fanout.tickId < run.lastPoseTickId
  ) {
    return
  }
  if (fanout.tickId > run.lastPoseTickId) run.lastPoseTickId = fanout.tickId

  const players = fanout.players.filter((pose) => {
    if (packetId <= 0n) return true
    const seen = run.posePkt.get(pose.playerId) ?? 0n
    if (packetId <= seen) return false
    run.posePkt.set(pose.playerId, packetId)
    return true
  })
  if (players.length === 0) return
  const now = performance.now()
  applyLivePoses(run, players, {
    tickId: fanout.tickId,
    nowMs: now,
    receivedAtMs: wire?.receivedAtMs ?? now,
    serverTimeMs: wire ? Number(wire.serverTimeMs) : 0,
    envelopeSessionElapsedMs: getServerSessionElapsedMs(now) ?? undefined,
  })
}

export function applyPoseRepair(run: WorldRun, repair: PoseRepair): boolean {
  if (!run.builtRef.current || !run.restingRef.current) return false
  const fresh = repair.players.filter((pose) => {
    const seen = run.posePkt.get(pose.playerId) ?? 0n
    if (repair.head < seen) return false
    run.posePkt.set(pose.playerId, repair.head)
    return true
  })
  if (fresh.length > 0) {
    const now = performance.now()
    applyLivePoses(run, fresh, {
      tickId: run.lastPoseTickId,
      nowMs: now,
      receivedAtMs: now,
      serverTimeMs: undefined,
      envelopeSessionElapsedMs: getServerSessionElapsedMs(now) ?? undefined,
    })
    if (isDevModeEnabled()) {
      recordRecoveredWireCursors({
        buffer: run.wireTraceBuffer,
        localPlayerId: run.playerRef.current.id,
        wireCursors: run.remoteCursorRef.current,
        playerIds: fresh.map((pose) => pose.playerId),
      })
      run.setWireTracks(run.wireTraceBuffer.snapshot())
    }
  }
  return true
}

/** Snapshot poses are a full set, so holes at or below the newest datagram are healed. */
export function coverPoseHoles(
  run: WorldRun,
  playerIds: readonly string[],
): void {
  const latest = run.packetRepair?.latest() ?? 0n
  if (latest <= 0n) return
  for (const id of playerIds) {
    const seen = run.posePkt.get(id) ?? 0n
    if (latest > seen) run.posePkt.set(id, latest)
  }
  run.packetRepair?.coverThrough(latest)
}

function applyLivePoses(
  run: WorldRun,
  players: readonly PlayerPose[],
  ingress: {
    tickId: bigint
    nowMs: number
    receivedAtMs: number
    serverTimeMs: number | undefined
    envelopeSessionElapsedMs: number | undefined
  },
): void {
  const geo = run.builtRef.current
  const resting = run.restingRef.current
  if (!geo || !resting) return
  const now = ingress.nowMs
  const heldBefore = run.remoteHeldRef.current
  const { nextCursors, nextHeld } = run.remoteSync.applyTickMaps({
    localPlayerId: run.playerRef.current.id,
    cols: geo.cols,
    rows: geo.rows,
    resting,
    players: tickPlayers(players),
    holdings: run.holdingsRef.current.map((h) => ({
      playerId: h.playerId,
      memberPieceIndices: h.memberPieceIndices,
      anchorPieceIndex: h.anchorPieceIndex,
      groupId: h.groupId,
      rotation: h.rotation,
    })),
    prevCursors: run.remoteCursorRef.current,
    prevHeld: run.remoteHeldRef.current,
    cursorSmooth: run.remoteCursorSmoothRef.current,
    presentation: run.remotePresentationRef.current,
    presentationDelayMs: run.presentationDelayMsRef.current,
    nowMs: now,
    sessionId: run.sessionId,
  })
  emitRemoteReleaseTickEdges({
    sessionId: run.sessionId,
    syncProfile: run.remoteSync.profile,
    tickId: Number(run.lastPoseTickId),
    boardRev: Number(run.lastAppliedBoardRev),
    prevHeld: heldBefore,
    nextHeld,
    presentation: run.remotePresentationRef.current,
    resting,
  })
  run.remoteCursorRef.current = nextCursors
  run.remoteHeldRef.current = nextHeld
  for (const [id, wire] of nextCursors) {
    if (!wire.hide) run.authoritativeWireRef.current.set(id, wire)
  }
  if (run.remoteSync.usesRepairedPresentation) {
    for (const pose of players) {
      if (pose.playerId === run.playerRef.current.id) continue
      if (pose.cursorMotionStale) {
        run.remoteMotionStaleRef.current.set(pose.playerId, true)
      } else {
        run.remoteMotionStaleRef.current.delete(pose.playerId)
      }
    }
  }
  noteAppliedPlayerPoses(run, {
    players,
    tickId: ingress.tickId,
    nowMs: ingress.nowMs,
    receivedAtMs: ingress.receivedAtMs,
    envelopeSessionElapsedMs: ingress.envelopeSessionElapsedMs,
    serverTimeMs: ingress.serverTimeMs,
  })
}
