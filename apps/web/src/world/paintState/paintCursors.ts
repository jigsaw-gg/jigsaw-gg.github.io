import { extrapolateRelayWireCursor } from '../motion/playback.ts'
import { grabPickAtRest } from '../grabPresentation.ts'
import { cursorColor } from '../groups/layout.ts'
import type { MousePathSmoother } from '../mousePathSmoother/smoother.ts'
import type { Placement } from '../placement/types.ts'
import type {
  CursorTarget,
  RemoteCursor,
  RemoteHeld,
  RemotePresentationPhase,
} from '../models.ts'

/** Resting anchor matches painted hold — drop release overlay. */
export const SETTLE_PX = 6
/** While wire `resting` lags the painted hold, freeze cursor chase (relay release handoff). */
const settlingCursorFrozen = new Set<string>()

export function cursorsEqual(
  left: readonly RemoteCursor[],
  right: readonly RemoteCursor[],
): boolean {
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i++) {
    const a = left[i]
    const b = right[i]
    if (!a || !b || a.id !== b.id) return false
    if (Math.abs(a.x - b.x) > 0.2 || Math.abs(a.y - b.y) > 0.2) return false
  }
  return true
}

export function sameStrings(
  left: readonly string[],
  right: readonly string[],
): boolean {
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false
  return true
}

export function boardsEqual(
  left: readonly Placement[],
  right: readonly Placement[],
): boolean {
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i++) {
    const a = left[i]
    const b = right[i]
    if (!a || !b) return false
    if (a.group !== b.group) return false
    if (Math.abs(a.x - b.x) > 0.05 || Math.abs(a.y - b.y) > 0.05) return false
  }
  return true
}

export type PaintFrameInput = {
  resting: readonly Placement[]
  remoteCursors: ReadonlyMap<string, CursorTarget>
  remoteCursorSmooth: ReadonlyMap<string, MousePathSmoother>
  remoteHeld: ReadonlyMap<string, RemoteHeld>
  presentation: Map<string, RemotePresentationPhase>
  localClaimedGroup: string | null
  peerNames: ReadonlyMap<string, string>
  fallbackName: string
  dtSec: number
  now: number
}

export function paintRemoteCursors(input: PaintFrameInput): {
  cursors: RemoteCursor[]
  remoteCursorPoses: {
    id: string
    x: number
    y: number
    targetX: number
    targetY: number
  }[]
  paintedByPlayer: Map<string, { x: number; y: number }>
} {
  const nextCursors: RemoteCursor[] = []
  const remoteCursorPoses: {
    id: string
    x: number
    y: number
    targetX: number
    targetY: number
  }[] = []

  const paintedByPlayer = new Map<string, { x: number; y: number }>()

  const paintIds = new Set<string>([
    ...input.remoteCursors.keys(),
    ...input.remoteCursorSmooth.keys(),
    ...input.presentation.keys(),
  ])

  for (const id of paintIds) {
    const cursor = input.remoteCursors.get(id)
    const phase = input.presentation.get(id)
    const smooth = input.remoteCursorSmooth.get(id)
    if (!cursor && !smooth) continue
    const wire = cursor ?? { x: 0, y: 0, hide: true }
    if (
      wire.hide &&
      phase?.kind !== 'settling' &&
      phase?.kind !== 'approaching_grab' &&
      phase?.kind !== 'parking'
    )
      continue

    if (phase?.kind === 'settling' && smooth) {
      const restingAnchor = input.resting.find((p) => p.id === phase.anchorId)
      if (restingAnchor) {
        const boardTargetX = restingAnchor.x - phase.offsetX
        const boardTargetY = restingAnchor.y - phase.offsetY
        const painted = smooth.paintedPose()
        const restGapPx =
          painted == null
            ? 0
            : Math.hypot(
                painted.x + phase.offsetX - restingAnchor.x,
                painted.y + phase.offsetY - restingAnchor.y,
              )
        let targetX = boardTargetX
        let targetY = boardTargetY
        if (painted != null && restGapPx > SETTLE_PX) {
          if (!settlingCursorFrozen.has(id)) {
            smooth.commitPresentedPose(input.now)
            settlingCursorFrozen.add(id)
          }
          targetX = painted.x
          targetY = painted.y
        } else {
          settlingCursorFrozen.delete(id)
        }
        smooth.setTarget(targetX, targetY, input.now)
      }
    } else if (settlingCursorFrozen.has(id)) {
      settlingCursorFrozen.delete(id)
    }

    if (phase?.kind === 'approaching_grab' && smooth) {
      const restingAnchor = input.resting.find((p) => p.id === phase.anchorId)
      if (restingAnchor) {
        const target = phase.offsetReady
          ? grabPickAtRest(restingAnchor, phase.offsetX, phase.offsetY)
          : { x: restingAnchor.x, y: restingAnchor.y }
        smooth.setTarget(target.x, target.y, input.now)
      }
    }

    if (phase?.kind === 'parking' && smooth) {
      smooth.setTarget(phase.parkX, phase.parkY, input.now)
    }

    const relayWire =
      smooth == null && !wire.hide && wire.wireAtMs !== undefined
        ? extrapolateRelayWireCursor(wire, input.now)
        : null
    const pose = smooth?.step(input.dtSec, input.now) ??
      relayWire ?? { x: wire.x, y: wire.y }

    const delayed = smooth?.delayedTarget()
    const wireTarget =
      smooth != null && !wire.hide && wire.wireAtMs !== undefined
        ? extrapolateRelayWireCursor(wire, input.now)
        : (relayWire ?? { x: wire.x, y: wire.y })
    remoteCursorPoses.push({
      id,
      x: pose.x,
      y: pose.y,
      targetX: delayed?.x ?? wireTarget.x,
      targetY: delayed?.y ?? wireTarget.y,
    })
    paintedByPlayer.set(id, pose)
    nextCursors.push({
      id,
      name: input.peerNames.get(id) ?? input.fallbackName,
      color: cursorColor(id),
      x: pose.x,
      y: pose.y,
    })
  }
  nextCursors.sort((a, b) => a.id.localeCompare(b.id))
  return {
    cursors: nextCursors,
    remoteCursorPoses,
    paintedByPlayer,
  }
}
