import { SESSION_ELAPSED_MS_ATTR } from './attrs.ts'

/** Format authoritative server session clock as `minutes:seconds.fff`. */
export function formatServerSessionTime(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms))
  const minutes = Math.floor(clamped / 60_000)
  const withinMinute = clamped % 60_000
  const seconds = Math.floor(withinMinute / 1000)
  const frac = withinMinute % 1000
  return `${minutes}:${String(seconds).padStart(2, '0')}.${String(frac).padStart(3, '0')}`
}

export type ServerSessionClock = {
  elapsedMs: number
  receivedAt: number
}

export type ServerSessionClockOutcome =
  | { status: 'unchanged' }
  | { status: 'cleared' }
  | { status: 'applied' }
  | {
      status: 'regressed'
      previousMs: number
      offeredMs: number
      regressionMs: number
    }
  | {
      status: 'catch_up'
      previousMs: number
      offeredMs: number
      jumpMs: number
    }

let serverSessionClock: ServerSessionClock | null = null
const clockListeners = new Set<() => void>()

/** Cached for `useSyncExternalStore` — must be stable between store notifications. */
let sessionTimeDisplaySnapshot: string | null = null

const CLOCK_CATCH_UP_MS = 2500

function refreshSessionTimeDisplaySnapshot(): boolean {
  const ms = getServerSessionElapsedMs()
  const next = ms === null ? null : formatServerSessionTime(ms)
  if (next === sessionTimeDisplaySnapshot) return false
  sessionTimeDisplaySnapshot = next
  return true
}

/** Update from `ServerEnvelope.session_elapsed_ms` (authoritative). */
export function setServerSessionElapsedMs(
  elapsedMs: number | null,
): ServerSessionClockOutcome {
  if (elapsedMs === null || !Number.isFinite(elapsedMs) || elapsedMs < 0) {
    if (serverSessionClock === null) return { status: 'unchanged' }
    serverSessionClock = null
    sessionTimeDisplaySnapshot = null
    for (const listener of clockListeners) listener()
    return { status: 'cleared' }
  }
  const rounded = Math.floor(elapsedMs)
  if (serverSessionClock && rounded < serverSessionClock.elapsedMs) {
    return {
      status: 'regressed',
      previousMs: serverSessionClock.elapsedMs,
      offeredMs: rounded,
      regressionMs: serverSessionClock.elapsedMs - rounded,
    }
  }
  const catchUp =
    serverSessionClock &&
    rounded - serverSessionClock.elapsedMs > CLOCK_CATCH_UP_MS
      ? {
          previousMs: serverSessionClock.elapsedMs,
          offeredMs: rounded,
          jumpMs: rounded - serverSessionClock.elapsedMs,
        }
      : null
  const next: ServerSessionClock = {
    elapsedMs: rounded,
    receivedAt: performance.now(),
  }
  if (
    serverSessionClock &&
    serverSessionClock.elapsedMs === next.elapsedMs &&
    Math.abs(serverSessionClock.receivedAt - next.receivedAt) < 0.5
  ) {
    return { status: 'unchanged' }
  }
  serverSessionClock = next
  refreshSessionTimeDisplaySnapshot()
  for (const listener of clockListeners) listener()
  if (catchUp) {
    return { status: 'catch_up', ...catchUp }
  }
  return { status: 'applied' }
}

export function getServerSessionElapsedMs(
  now = performance.now(),
): number | null {
  if (!serverSessionClock) return null
  return Math.floor(
    serverSessionClock.elapsedMs + (now - serverSessionClock.receivedAt),
  )
}

export function subscribeServerSessionClock(listener: () => void): () => void {
  clockListeners.add(listener)
  return () => {
    clockListeners.delete(listener)
  }
}

/** Smooth overlay display between ~10 Hz wire updates. */
export function subscribeSessionTimeDisplay(listener: () => void): () => void {
  let frame = 0
  const stopFrame = () => {
    if (frame) {
      window.cancelAnimationFrame(frame)
      frame = 0
    }
  }
  const startFrame = () => {
    stopFrame()
    if (!serverSessionClock) return
    const tick = () => {
      if (refreshSessionTimeDisplaySnapshot()) listener()
      if (serverSessionClock) {
        frame = window.requestAnimationFrame(tick)
      }
    }
    frame = window.requestAnimationFrame(tick)
  }
  const unsubClock = subscribeServerSessionClock(() => {
    refreshSessionTimeDisplaySnapshot()
    listener()
    if (serverSessionClock) startFrame()
    else stopFrame()
  })
  if (serverSessionClock) {
    refreshSessionTimeDisplaySnapshot()
    startFrame()
  }
  return () => {
    unsubClock()
    stopFrame()
  }
}

export function getSessionTimeDisplay(): string | null {
  return sessionTimeDisplaySnapshot
}

/** Scalar attribute for OTEL spans (last wire value at span creation). */
export function sessionTimeAttributes(): Record<string, number> {
  const ms = serverSessionClock?.elapsedMs
  if (ms === undefined) return {}
  return { [SESSION_ELAPSED_MS_ATTR]: ms }
}
