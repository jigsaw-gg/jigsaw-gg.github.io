import {
  playAudioSrc as playEngineSrc,
  preloadAudioSrc,
  unlockAudioEngine,
} from './audioEngine.ts'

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
  unlockAudioEngine(src)
  unlocked.current = true
}

export function playAudioSrc(src: string): void {
  playEngineSrc(src)
}

export { preloadAudioSrc }
