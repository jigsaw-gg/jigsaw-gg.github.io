/**
 * Dev-mode gate.
 *
 * Local `vite` (`import.meta.env.DEV`) is always on. GitHub Pages builds keep
 * the same UI in the bundle but hidden until the About page key sequence
 * stores conditional mode in localStorage.
 *
 * OpenTelemetry export, the browser log, and prepared-test shortcuts stay
 * compile-time local-only. Pages builds inline empty OTEL env and must not
 * ship credentials.
 */

const STORAGE_KEY = 'jigsaw.dev.mode'
const CONDITIONAL_VALUE = 'conditional'

/** Typed on the About page, not into a text field, to unlock Pages builds. */
export const DEV_MODE_UNLOCK_SEQUENCE = 'devmode'
/** Gap after which a partial unlock sequence is forgotten. */
export const DEV_MODE_UNLOCK_GAP_MS = 2000

const listeners = new Set<() => void>()

function readStored(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === CONDITIONAL_VALUE
  } catch {
    return false
  }
}

let conditional = readStored()

function emit(): void {
  for (const listener of listeners) listener()
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== null && event.key !== STORAGE_KEY) return
    const next = readStored()
    if (next === conditional) return
    conditional = next
    emit()
  })
}

/** About-page unlock persisted for this origin. Independent of local `vite`. */
export function isConditionalDevMode(): boolean {
  return conditional
}

/**
 * Local dev, or a GitHub Pages load that unlocked conditional mode.
 * Call at use time — the Pages flag can change without a reload.
 */
export function isDevModeEnabled(): boolean {
  return import.meta.env.DEV || conditional
}

export function enableConditionalDevMode(): void {
  if (conditional) return
  try {
    localStorage.setItem(STORAGE_KEY, CONDITIONAL_VALUE)
  } catch {
    return
  }
  conditional = true
  emit()
}

export function disableConditionalDevMode(): void {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Still drop the in-memory flag so this document turns the UI off.
  }
  if (!conditional) return
  conditional = false
  emit()
}

export function subscribeDevMode(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** One step of the About-page unlock sequence. Non-letters leave progress. */
export function advanceDevModeUnlock(
  progress: number,
  key: string,
): { progress: number; unlocked: boolean } {
  const secret = DEV_MODE_UNLOCK_SEQUENCE
  if (key.length !== 1) return { progress, unlocked: false }
  const normalized = key.toLowerCase()
  let next: number
  if (normalized === secret[progress]) {
    next = progress + 1
  } else if (normalized === secret[0]) {
    next = 1
  } else {
    next = 0
  }
  if (next >= secret.length) return { progress: 0, unlocked: true }
  return { progress: next, unlocked: false }
}
