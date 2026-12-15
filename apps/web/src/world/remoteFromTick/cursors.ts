import {
  acceptWireCursorSample,
  WIRE_TICK_CURSOR_JUMP_HOLDING_PX,
  WIRE_TICK_CURSOR_JUMP_PX,
  type WireTickIngressReject,
} from '../wireIngress.ts'
import {
  MousePathSmoother,
  type MousePathSmootherOptions,
} from '../mousePathSmoother/smoother.ts'
import type {
  CursorTarget,
  RemoteHeld,
  RemotePresentationPhase,
} from '../models.ts'
import { extendCursorHistory } from '../remoteSync/posePair.ts'
import type {
  TickPlayerPose,
  WireCursorReject,
  RemoteTickInput,
} from './types.ts'

function ensureSmoother(
  smoothers: Map<string, MousePathSmoother>,
  playerId: string,
  presentationDelayMs: number,
  options: Partial<MousePathSmootherOptions> = {},
): MousePathSmoother {
  let smooth = smoothers.get(playerId)
  if (!smooth) {
    smooth = new MousePathSmoother({
      renderDelayMs: presentationDelayMs,
      cruiseSpeed: 1200,
      catchUpSec: 0.12,
      catchUpAccel: 14_000,
      ...options,
    })
    smoothers.set(playerId, smooth)
  }
  return smooth
}

/**
 * Accepted wire this far from the painted hold is the real cursor.
 * Ingress already dropped a one-tick spike, so snap the piece onto it.
 */
const HOLD_CURSOR_WIRE_JUMP_PX = 260

/** Painted cursor diverged too far from wire — snap onto the accepted sample. */
const TRACKING_RESYNC_GAP_PX = 384

function feedCursorTarget(
  smooth: MousePathSmoother,
  phase: RemotePresentationPhase | undefined,
  wire: CursorTarget,
  nowMs: number,
  playerId: string,
): WireCursorReject | null {
  if (
    phase?.kind === 'settling' ||
    phase?.kind === 'approaching_grab' ||
    phase?.kind === 'parking'
  ) {
    return null
  }
  if (wire.hide) return null
  const painted = smooth.paintedPose()
  if (painted && phase?.kind === 'holding') {
    const jump = Math.hypot(wire.x - painted.x, wire.y - painted.y)
    if (jump > HOLD_CURSOR_WIRE_JUMP_PX) {
      smooth.jumpToTarget(wire.x, wire.y, nowMs)
      return {
        playerId,
        phase: 'holding',
        jumpPx: jump,
        paintedX: painted.x,
        paintedY: painted.y,
        wireX: wire.x,
        wireY: wire.y,
        resync: true,
      }
    }
  }
  if (painted && phase?.kind === 'tracking') {
    const wireGap = Math.hypot(wire.x - painted.x, wire.y - painted.y)
    if (wireGap > TRACKING_RESYNC_GAP_PX) {
      smooth.jumpToTarget(wire.x, wire.y, nowMs)
      return {
        playerId,
        phase: 'tracking',
        jumpPx: wireGap,
        paintedX: painted.x,
        paintedY: painted.y,
        wireX: wire.x,
        wireY: wire.y,
        resync: true,
      }
    }
  }
  smooth.setTarget(wire.x, wire.y, nowMs)
  return null
}

export function ingestWireCursors(
  input: RemoteTickInput,
  rejectedWireIngress: WireTickIngressReject[],
): Map<string, CursorTarget> {
  const nextCursors = new Map(input.prevCursors)
  for (const pose of input.players) {
    if (pose.playerId === input.localPlayerId) continue
    if (!pose.cursor) continue
    const packet = pose.cursor
    const prev = nextCursors.get(pose.playerId)
    const raw: CursorTarget = {
      x: packet.x,
      y: packet.y,
      hide: packet.hide,
      vx: packet.vx,
      vy: packet.vy,
      ax: packet.ax,
      ay: packet.ay,
      samples: prev?.samples,
    }
    const phase = input.presentation.get(pose.playerId)?.kind
    const maxJump =
      phase === 'holding' || phase === 'offset_pending'
        ? WIRE_TICK_CURSOR_JUMP_HOLDING_PX
        : WIRE_TICK_CURSOR_JUMP_PX
    const { wire, rejected } = acceptWireCursorSample(
      pose.playerId,
      prev,
      raw,
      maxJump,
    )
    if (rejected) rejectedWireIngress.push(rejected)
    const samples = packet.hide
      ? []
      : rejected
        ? wire.samples
        : extendCursorHistory(prev?.samples, packet, pose.cursorClientTimeMs)
    nextCursors.set(pose.playerId, {
      ...wire,
      vx: rejected ? wire.vx : packet.vx,
      vy: rejected ? wire.vy : packet.vy,
      ax: rejected ? wire.ax : packet.ax,
      ay: rejected ? wire.ay : packet.ay,
      samples,
      wireAtMs: rejected ? wire.wireAtMs : input.nowMs,
    })
  }
  return nextCursors
}

export function driveCursorSmoothers(
  input: RemoteTickInput,
  nextCursors: ReadonlyMap<string, CursorTarget>,
  nextHeld: ReadonlyMap<string, RemoteHeld>,
  now: number,
  rejectedWireCursors: WireCursorReject[],
): void {
  const posesByPlayer = new Map(
    input.players.map((pose) => [pose.playerId, pose] as const),
  )
  const liveWireCursorIds = new Set<string>()
  const remoteIds = new Set<string>([
    ...nextCursors.keys(),
    ...input.presentation.keys(),
  ])

  for (const playerId of remoteIds) {
    if (playerId === input.localPlayerId) continue
    const wire = nextCursors.get(playerId) ?? input.prevCursors.get(playerId)
    if (!wire) continue

    let phase = input.presentation.get(playerId)
    if (nextHeld.has(playerId)) {
      if (
        phase?.kind !== 'approaching_grab' &&
        phase?.kind !== 'offset_pending' &&
        phase?.kind !== 'holding'
      ) {
        phase = { kind: 'holding' }
        input.presentation.set(playerId, phase)
      }
    } else if (
      phase?.kind === 'settling' ||
      phase?.kind === 'approaching_grab' ||
      phase?.kind === 'parking'
    ) {
      // paint frame owns completion / commit; parking is stale-wire fallback
    } else {
      phase = { kind: 'tracking' }
      input.presentation.set(playerId, phase)
    }

    if (
      phase?.kind === 'settling' ||
      phase?.kind === 'approaching_grab' ||
      phase?.kind === 'parking'
    ) {
      liveWireCursorIds.add(playerId)
      ensureSmoother(input.cursorSmooth, playerId, input.presentationDelayMs)
      continue
    }

    if (wire.hide) continue
    const tickPose = posesByPlayer.get(playerId)
    if (tickPose?.cursorMotionStale) {
      liveWireCursorIds.add(playerId)
      ensureSmoother(input.cursorSmooth, playerId, input.presentationDelayMs)
      continue
    }
    liveWireCursorIds.add(playerId)
    const smooth = ensureSmoother(
      input.cursorSmooth,
      playerId,
      input.presentationDelayMs,
      phase?.kind === 'holding'
        ? { maxIngressJumpPx: 220, maxIngressJumpMs: 400 }
        : phase?.kind === 'tracking'
          ? { maxIngressJumpPx: 520, maxIngressJumpMs: 280 }
          : {},
    )
    const reject = feedCursorTarget(smooth, phase, wire, now, playerId)
    if (reject) rejectedWireCursors.push(reject)
  }

  for (const id of [...input.cursorSmooth.keys()]) {
    const phase = input.presentation.get(id)?.kind
    if (phase === 'settling' || phase === 'approaching_grab') continue
    if (!liveWireCursorIds.has(id) && !nextHeld.has(id)) {
      input.cursorSmooth.delete(id)
    }
  }
}

/** Absolute wire cursors from PoseSnapshot (authoritative, not extrapolated). */
export function applyPoseSnapshotWire(input: {
  localPlayerId: string
  players: readonly TickPlayerPose[]
  prevCursors: Map<string, CursorTarget>
  authoritativeWire: Map<string, CursorTarget>
}): Map<string, CursorTarget> {
  const next = new Map(input.prevCursors)
  for (const pose of input.players) {
    if (pose.playerId === input.localPlayerId) continue
    const cursor = pose.cursor
    if (!cursor || cursor.hide) {
      input.authoritativeWire.set(pose.playerId, { x: 0, y: 0, hide: true })
      continue
    }
    const wire: CursorTarget = { x: cursor.x, y: cursor.y, hide: false }
    input.authoritativeWire.set(pose.playerId, wire)
    next.set(pose.playerId, wire)
  }
  return next
}
