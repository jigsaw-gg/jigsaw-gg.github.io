/** Live focus + Page Visibility for OTEL and play keepalive (no React dep). */

export type TabVisibilityState = DocumentVisibilityState

const listeners = new Set<() => void>()

export function tabIsHidden(): boolean {
  if (typeof document === 'undefined') return false
  return document.visibilityState === 'hidden'
}

export function tabVisibilityState(): TabVisibilityState {
  if (typeof document === 'undefined') return 'visible'
  return document.visibilityState
}

/** `false` when another window/tab has focus — common for side‑by‑side play. */
export function documentHasFocus(): boolean {
  if (typeof document === 'undefined') return true
  return document.hasFocus()
}

/** Unfocused play window (may still be visible and painting). */
export function playWindowInactive(): boolean {
  return tabIsHidden() || !documentHasFocus()
}

export function subscribeTabVisibility(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function notify(): void {
  for (const listener of listeners) listener()
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', notify)
  window.addEventListener('focus', notify)
  window.addEventListener('blur', notify)
}
