let preferOgg: boolean | null = null

/** Prefer Vorbis when the browser can play it; otherwise MP3. */
export function preferredAudioSrc(basePath: string): string {
  if (preferOgg === null) {
    const probe = new Audio()
    preferOgg = probe.canPlayType('audio/ogg; codecs="vorbis"') !== ''
  }
  return `${basePath}.${preferOgg ? 'ogg' : 'mp3'}`
}

/** Resume audio after a user gesture so later remote events can play. */
export function unlockAudioSrc(
  src: string,
  unlocked: { current: boolean },
): void {
  if (unlocked.current) return
  const audio = new Audio(src)
  audio.muted = true
  void audio
    .play()
    .then(() => {
      audio.pause()
      audio.currentTime = 0
      unlocked.current = true
    })
    .catch(() => {
      // Autoplay policy still blocked; a later gesture can retry.
    })
}

export function playAudioSrc(src: string): void {
  const audio = new Audio(src)
  void audio.play().catch(() => {
    // Missing file or autoplay policy: the board still works without sound.
  })
}
