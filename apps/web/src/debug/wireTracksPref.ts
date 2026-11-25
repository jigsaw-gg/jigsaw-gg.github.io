const STORAGE_KEY = 'jigsaw.dev.wireTracks'

export function readWireTracksPref(): boolean {
  if (!import.meta.env.DEV) return false
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function writeWireTracksPref(enabled: boolean): void {
  if (!import.meta.env.DEV) return
  try {
    if (enabled) {
      window.localStorage.setItem(STORAGE_KEY, '1')
    } else {
      window.localStorage.removeItem(STORAGE_KEY)
    }
  } catch {
    // ignore
  }
}
