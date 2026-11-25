/** Live `document.visibilityState` for OTEL + play keepalive (no React dep). */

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
}
