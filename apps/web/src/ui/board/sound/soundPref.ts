const STORAGE_KEY = 'jigsaw-sound'

/** Sound is on unless this browser stored an explicit mute. */
export function readSoundPref(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== '0'
  } catch {
    return true
  }
}

export function writeSoundPref(enabled: boolean): void {
  try {
    if (enabled) localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, '0')
  } catch {
    // Private mode or a full disk leaves the choice for this visit only.
  }
}
