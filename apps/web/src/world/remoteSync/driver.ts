import {
  readLocalWorldSyncProfile,
  welcomeSyncProfile,
  type WorldSyncProfileName,
  type WorldSyncWelcome,
} from '../syncProfile.ts'
import { applyRemoteTickMaps } from '../remoteFromTick/index.ts'
import { applyRelayRemoteTickMaps } from './relayFromTick.ts'
import type { RemotePresentationPhase } from '../models.ts'
import type { TickHolding, TickPlayerPose } from '../remoteFromTick/index.ts'
import type { CursorTarget, RemoteHeld } from '../models.ts'
import { extrapolateRelayWireCursor } from '../motion/index.ts'
import { MousePathSmoother } from '../mousePathSmoother/index.ts'
import type { Placement } from '../placement/index.ts'
import type { WireCursorReject } from '../remoteFromTick/index.ts'
import type { WireTickIngressReject } from '../wireIngress.ts'

export type RemoteTickApplyInput = {
  localPlayerId: string
  cols: number
  rows: number
  resting: readonly Placement[]
  players: readonly TickPlayerPose[]
  holdings: readonly TickHolding[]
  prevCursors: ReadonlyMap<string, CursorTarget>
  prevHeld: ReadonlyMap<string, RemoteHeld>
  cursorSmooth: Map<string, MousePathSmoother>
  presentation: Map<string, RemotePresentationPhase>
  presentationDelayMs: number
  nowMs?: number
  feedCursors?: boolean
  sessionId?: string
}

export type RemoteTickApplyResult = {
  nextCursors: Map<string, CursorTarget>
  nextHeld: Map<string, RemoteHeld>
  rejectedWireCursors: WireCursorReject[]
  rejectedWireIngress: WireTickIngressReject[]
}

/** Pluggable observer-side remote cursor + hold presentation. */
export interface RemoteSyncDriver {
  readonly profile: WorldSyncProfileName
  /** When false, skip client parking paint hooks (stream-stale resync is profile-agnostic). */
  readonly usesRepairedPresentation: boolean
  presentationDelayMs(welcome: WorldSyncWelcome): number
  applyTickMaps(input: RemoteTickApplyInput): RemoteTickApplyResult
  onWelcome(welcome: WorldSyncWelcome): void
}

class RepairedRemoteSyncDriver implements RemoteSyncDriver {
  readonly profile = 'repaired' as const
  readonly usesRepairedPresentation = true

  presentationDelayMs(welcome: WorldSyncWelcome): number {
    return welcome.presentationDelayMs > 0 ? welcome.presentationDelayMs : 100
  }

  applyTickMaps(input: RemoteTickApplyInput): RemoteTickApplyResult {
    return applyRemoteTickMaps(input)
  }

  onWelcome(_welcome: WorldSyncWelcome): void {
    void _welcome
  }
}

/** Chase wire targets — smooth motion between ticks under server NETWORK_GLITCH delay. */
const RELAY_CURSOR_SMOOTH_MS = 90
/** After a long observer tick gap, snap paint to wire instead of chasing. */
const RELAY_WIRE_GAP_RESET_MS = 420
/** Wire target farther than this from paint ⇒ snap (avoids multi-second glide). */
const RELAY_WIRE_SNAP_JUMP_PX = 140

class RelayRemoteSyncDriver implements RemoteSyncDriver {
  readonly profile = 'relay' as const
  readonly usesRepairedPresentation = false

  presentationDelayMs(welcome: WorldSyncWelcome): number {
    const ms = welcome.presentationDelayMs
    return ms > 0 ? ms : RELAY_CURSOR_SMOOTH_MS
  }

  applyTickMaps(input: RemoteTickApplyInput): RemoteTickApplyResult {
    const now = input.nowMs ?? performance.now()
    const { nextCursors, nextHeld } = applyRelayRemoteTickMaps({
      localPlayerId: input.localPlayerId,
      cols: input.cols,
      rows: input.rows,
      resting: input.resting,
      players: input.players,
      holdings: input.holdings,
      prevCursors: input.prevCursors,
      prevHeld: input.prevHeld,
      presentation: input.presentation,
      nowMs: now,
      sessionId: input.sessionId,
    })

    if (input.feedCursors !== false) {
      for (const [playerId, wire] of nextCursors) {
        if (playerId === input.localPlayerId || wire.hide) continue
        if (input.presentation.get(playerId)?.kind === 'settling') continue
        const prevWire = input.prevCursors.get(playerId)
        const wireGapMs =
          prevWire?.wireAtMs != null ? now - prevWire.wireAtMs : 0
        let smooth = input.cursorSmooth.get(playerId)
        if (!smooth) {
          smooth = new MousePathSmoother({
            renderDelayMs: 0,
            cruiseSpeed: 9_000,
            maxSpeed: 14_000,
            catchUpSec: 0.08,
            accel: 12_000,
            brake: 14_000,
            catchUpAccel: 22_000,
          })
          input.cursorSmooth.set(playerId, smooth)
        }
        const target = extrapolateRelayWireCursor(wire, now)
        const painted = smooth.paintedPose()
        const jumpPx = painted
          ? Math.hypot(target.x - painted.x, target.y - painted.y)
          : 0
        const snap =
          wireGapMs >= RELAY_WIRE_GAP_RESET_MS ||
          jumpPx >= RELAY_WIRE_SNAP_JUMP_PX
        if (snap) {
          smooth.jumpToTarget(target.x, target.y, now)
        } else {
          smooth.setTarget(target.x, target.y, now)
        }
      }
    }

    return {
      nextCursors,
      nextHeld,
      rejectedWireCursors: [],
      rejectedWireIngress: [],
    }
  }

  onWelcome(_welcome: WorldSyncWelcome): void {
    void _welcome
  }
}

export function createRemoteSyncDriver(
  localPreference: WorldSyncProfileName = readLocalWorldSyncProfile(),
): RemoteSyncDriver {
  return localPreference === 'relay'
    ? new RelayRemoteSyncDriver()
    : new RepairedRemoteSyncDriver()
}

export function activeProfileFromWelcome(
  welcome: WorldSyncWelcome,
): WorldSyncProfileName {
  return welcomeSyncProfile(welcome)
}
