import type { Placement } from '../../../world/placement/index.ts'

const MP3_SRC = '/sounds/piece-connect.mp3'
const OGG_SRC = '/sounds/piece-connect.ogg'

let unlocked = false
let chosenSrc: string | null = null

function connectSrc(): string {
  if (chosenSrc) return chosenSrc
  const probe = new Audio()
  chosenSrc =
    probe.canPlayType('audio/ogg; codecs="vorbis"') !== '' ? OGG_SRC : MP3_SRC
  return chosenSrc
}

/** Resume audio after a user gesture so later remote joins can play. */
export function unlockConnectSound(): void {
  if (unlocked) return
  const audio = new Audio(connectSrc())
  audio.muted = true
  void audio
    .play()
    .then(() => {
      audio.pause()
      audio.currentTime = 0
      unlocked = true
    })
    .catch(() => {
      // Autoplay policy still blocked; a later gesture can retry.
    })
}

export function playConnectSound(): void {
  const audio = new Audio(connectSrc())
  void audio.play().catch(() => {
    // Missing file or autoplay policy: the board still works without the click.
  })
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
