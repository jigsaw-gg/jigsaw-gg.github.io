import {
  readLocalWorldSyncProfile,
  welcomeSyncProfile,
  type WorldSyncProfileName,
  type WorldSyncWelcome,
} from '../syncProfile.ts'
import { applyRemoteTickMaps } from '../remoteFromTick.ts'
import { applyRelayRemoteTickMaps } from './relayFromTick.ts'
import type { RemotePresentationPhase } from '../models.ts'
import type { TickHolding, TickPlayerPose } from '../remoteFromTick.ts'
import type { CursorTarget, RemoteHeld } from '../models.ts'
import type { MousePathSmoother } from '../mousePathSmoother.ts'
import type { Placement } from '../placement.ts'
import type { WireCursorReject } from '../remoteFromTick.ts'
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

class RelayRemoteSyncDriver implements RemoteSyncDriver {
  readonly profile = 'relay' as const
  readonly usesRepairedPresentation = false

  presentationDelayMs(_welcome: WorldSyncWelcome): number {
    void _welcome
    return 0
  }

  applyTickMaps(input: RemoteTickApplyInput): RemoteTickApplyResult {
    input.cursorSmooth.clear()
    const { nextCursors, nextHeld } = applyRelayRemoteTickMaps(input)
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
