const STORAGE_KEY = 'jigsaw.dev.cheat'

export function readCheatPref(): boolean {
  if (!import.meta.env.DEV) return false
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function writeCheatPref(enabled: boolean): void {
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
