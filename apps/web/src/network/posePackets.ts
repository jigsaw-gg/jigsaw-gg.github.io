import { createCrockfordBase32Id } from '../core/id.ts'
import { event, PLAYER_ID_ATTR, SESSION_ID_ATTR } from '../otel/index.ts'
import type { MissingUpdates, PlayerPose } from './gen/game_pb.ts'

const GRACE_MS = 40
const RETRY_MS = 300
/** Above this, the client stops listing holes and claims only the newest packet. */
const MAX_HOLES = 512
const REQUEST_HOLES = 128

/**
 * Packet ids the client has not seen. `earliest === 0` means only `latest`
 * is claimed (the hole list overflowed).
 */
class PacketTracker {
  earliest = 1n
  latest = 0n
  private readonly missing = new Set<bigint>()
  private overflow = false

  reset(): void {
    this.earliest = 1n
    this.latest = 0n
    this.missing.clear()
    this.overflow = false
  }

  /** @returns true when there is something to ask the server about. */
  observe(id: bigint): boolean {
    if (id <= 0n) return false
    if (this.overflow) {
      if (id > this.latest) this.latest = id
      return true
    }
    if (this.latest === 0n) {
      for (let hole = 1n; hole < id; hole++) this.missing.add(hole)
      this.latest = id
    } else if (id > this.latest) {
      for (let hole = this.latest + 1n; hole < id; hole++)
        this.missing.add(hole)
      this.latest = id
    } else {
      this.missing.delete(id)
    }
    if (this.missing.size > MAX_HOLES) {
      this.missing.clear()
      this.earliest = 0n
      this.overflow = true
      return true
    }
    this.compact()
    return this.hasHoles()
  }

  hasHoles(): boolean {
    return this.overflow || this.missing.size > 0
  }

  claim(
    limit: number,
  ): { earliest: bigint; latest: bigint; missing: bigint[] } | null {
    if (this.latest === 0n) return null
    if (this.overflow) {
      return { earliest: 0n, latest: this.latest, missing: [] }
    }
    if (this.missing.size === 0) return null
    const missing = [...this.missing]
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .slice(0, limit)
    return { earliest: this.earliest, latest: this.latest, missing }
  }

  resolve(ids: readonly bigint[], overflowClaim: boolean): void {
    for (const id of ids) this.missing.delete(id)
    if (overflowClaim) {
      this.overflow = false
      this.earliest = this.latest === 0n ? 1n : this.latest
      this.missing.clear()
    }
    this.compact()
  }

  /** A full pose snapshot healed every hole at or below `id`. */
  coverThrough(id: bigint): void {
    if (id <= 0n) return
    for (const hole of [...this.missing]) {
      if (hole <= id) this.missing.delete(hole)
    }
    if (this.overflow && id >= this.latest) {
      this.overflow = false
      this.earliest = this.latest === 0n ? 1n : this.latest
    }
    this.compact()
  }

  private compact(): void {
    if (this.earliest === 0n) return
    while (this.earliest < this.latest && !this.missing.has(this.earliest)) {
      this.earliest += 1n
    }
  }
}

export type PoseRepair = {
  head: bigint
  players: PlayerPose[]
}

export type MissingUpdatesSend = {
  missingUpdateId: string
  latestReceivedPacket: bigint
  missingPackets: bigint[]
  earliestUninterruptedPacket: bigint
}

export class WorldPacketRepair {
  private readonly tracker = new PacketTracker()
  private readonly opts: {
    gameId: string
    playerId: string
    send: (req: MissingUpdatesSend) => void
    /** Return false when the reply could not be applied yet. */
    onRepair: (repair: PoseRepair) => boolean
  }
  private timer = 0
  private inflight = false
  private stopped = false
  private inflightId = ''
  private inflightMissing: bigint[] = []
  private inflightOverflow = false

  constructor(opts: {
    gameId: string
    playerId: string
    send: (req: MissingUpdatesSend) => void
    onRepair: (repair: PoseRepair) => boolean
  }) {
    this.opts = opts
  }

  reset(): void {
    this.tracker.reset()
    this.inflight = false
    this.inflightId = ''
    this.inflightMissing = []
    this.inflightOverflow = false
    if (this.timer) {
      window.clearTimeout(this.timer)
      this.timer = 0
    }
  }

  stop(): void {
    this.stopped = true
    if (this.timer) {
      window.clearTimeout(this.timer)
      this.timer = 0
    }
  }

  latest(): bigint {
    return this.tracker.latest
  }

  observe(packetId: bigint): void {
    if (this.stopped) return
    if (!this.tracker.observe(packetId)) return
    this.schedule(GRACE_MS)
  }

  coverThrough(packetId: bigint): void {
    this.tracker.coverThrough(packetId)
    if (!this.tracker.hasHoles() && this.timer) {
      window.clearTimeout(this.timer)
      this.timer = 0
    }
  }

  /** Reliable-stream reply. A mismatched id is a late retry and is ignored. */
  takeReply(reply: MissingUpdates): void {
    if (this.stopped || reply.missingUpdateId !== this.inflightId) return
    if (this.timer) {
      window.clearTimeout(this.timer)
      this.timer = 0
    }
    this.inflight = false
    const applied = this.opts.onRepair({
      head: reply.headPacketId,
      players: reply.players,
    })
    if (!applied) {
      this.schedule(RETRY_MS)
      return
    }
    this.tracker.resolve(this.inflightMissing, this.inflightOverflow)
    event('networking', 'game_missing_updates', {
      [SESSION_ID_ATTR]: this.opts.gameId,
      [PLAYER_ID_ATTR]: this.opts.playerId,
      headPacketId: Number(reply.headPacketId),
      playerCount: reply.players.length,
      holeCount: this.inflightMissing.length,
    })
    if (this.tracker.hasHoles()) this.schedule(GRACE_MS)
  }

  private schedule(delayMs: number): void {
    if (this.stopped || this.inflight || this.timer) return
    if (!this.tracker.hasHoles()) return
    this.timer = window.setTimeout(() => {
      this.timer = 0
      this.send()
    }, delayMs)
  }

  private send(): void {
    if (this.stopped || this.inflight) return
    const claim = this.tracker.claim(REQUEST_HOLES)
    if (!claim) return
    const missingUpdateId = createCrockfordBase32Id()
    this.inflight = true
    this.inflightId = missingUpdateId
    this.inflightMissing = claim.missing
    this.inflightOverflow = claim.earliest === 0n
    this.opts.send({
      missingUpdateId,
      latestReceivedPacket: claim.latest,
      missingPackets: claim.missing,
      earliestUninterruptedPacket: claim.earliest,
    })
    this.timer = window.setTimeout(() => {
      this.timer = 0
      if (this.stopped || this.inflightId !== missingUpdateId) return
      this.inflight = false
      event('networking', 'game_missing_updates_failed', {
        [SESSION_ID_ATTR]: this.opts.gameId,
        [PLAYER_ID_ATTR]: this.opts.playerId,
        message: 'no reply',
      })
      this.send()
    }, RETRY_MS)
  }
}
