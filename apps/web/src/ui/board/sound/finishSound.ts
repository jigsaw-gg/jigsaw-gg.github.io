import { mixSeed, mulberry32 } from '../../../jigsaw/index.ts'
import { playAudioSrc, preferredAudioSrc, unlockAudioSrc } from './audioSrc.ts'

/** Sorted so every client maps the same seed to the same clip. */
const FINISH_CLIPS = [
  '/sounds/unlicense/bloom_theme_4',
  '/sounds/unlicense/bloom_theme_5',
  '/sounds/unlicense/meditative_bloom_original',
] as const

const FINISH_SALT = 81_033

const unlocked = { current: false }

export function finishClipIndex(seed: number): number {
  const rng = mulberry32(mixSeed(seed >>> 0, FINISH_SALT))
  return Math.floor(rng() * FINISH_CLIPS.length)
}

export function finishSoundSrc(seed: number): string {
  const clip = FINISH_CLIPS[finishClipIndex(seed)] ?? FINISH_CLIPS[0]
  return preferredAudioSrc(clip)
}

export function unlockFinishSound(seed: number): void {
  unlockAudioSrc(finishSoundSrc(seed), unlocked)
}

export function unlockAllFinishSounds(): void {
  for (const clip of FINISH_CLIPS) {
    unlockAudioSrc(preferredAudioSrc(clip), unlocked)
  }
}

export function playFinishSound(seed: number): void {
  playAudioSrc(finishSoundSrc(seed))
}
