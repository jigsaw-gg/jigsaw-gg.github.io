import type { Placement } from '../../../world/placement/index.ts'
import { playAudioSrc, preferredAudioSrc, unlockAudioSrc } from './audioSrc.ts'

const CONNECT_BASE = '/sounds/sonniss-gdc/piece-connect'

const unlocked = { current: false }

function connectSrc(): string {
  return preferredAudioSrc(CONNECT_BASE)
}

/** Resume audio after a user gesture so later remote joins can play. */
export function unlockConnectSound(): void {
  unlockAudioSrc(connectSrc(), unlocked)
}

export function playConnectSound(): void {
  playAudioSrc(connectSrc())
}

/** True when two pieces that belonged to different groups now share one. */
export function groupsJustConnected(
  prev: readonly Placement[],
  next: readonly Placement[],
): boolean {
  if (prev.length === 0 || prev.length !== next.length) return false
  const prevGroup = new Map(prev.map((piece) => [piece.id, piece.group]))
  const firstPrevByNext = new Map<string, string>()
  for (const piece of next) {
    const before = prevGroup.get(piece.id)
    if (before === undefined) return false
    const seen = firstPrevByNext.get(piece.group)
    if (seen === undefined) firstPrevByNext.set(piece.group, before)
    else if (seen !== before) return true
  }
  return false
}
