import { isDevModeEnabled } from '../core/devMode.ts'

const STORAGE_KEY = 'jigsaw.dev.wireTracks'

export function readWireTracksPref(): boolean {
  if (!isDevModeEnabled()) return false
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function writeWireTracksPref(enabled: boolean): void {
  if (!isDevModeEnabled()) return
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
