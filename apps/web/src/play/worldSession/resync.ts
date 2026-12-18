import { event, SESSION_ID_ATTR } from '../../otel/index.ts'
import { playWindowInactive, tabIsHidden } from '../../core/tabVisibility.ts'
import {
  RECONNECT_COOLDOWN_MS,
  RESYNC_COOLDOWN_MS,
  WORLD_STREAM_RECONNECT_MS,
  WORLD_TICK_STALE_HIDDEN_MS,
  WORLD_TICK_STALE_MS,
} from './constants.ts'
import type { WorldRun } from './runtime.ts'

export function worldStreamStale(run: WorldRun, now: number): boolean {
  return (
    run.lastWorldFreshAtMs > 0 &&
    now - run.lastWorldFreshAtMs >
      (tabIsHidden() || playWindowInactive()
        ? WORLD_TICK_STALE_HIDDEN_MS
        : WORLD_TICK_STALE_MS)
  )
}

function maybeReconnectStaleWorld(run: WorldRun, now: number): void {
  if (run.closed || run.reconnectInFlight) return
  if (now - run.lastWorldFreshAtMs < WORLD_STREAM_RECONNECT_MS) return
  if (now - run.lastReconnectAtMs < RECONNECT_COOLDOWN_MS) return
  const sess = run.sessionRef.current
  if (!sess) return
  run.reconnectInFlight = true
  run.lastReconnectAtMs = now
  event('networking', 'game_world_reconnect', {
    [SESSION_ID_ATTR]: run.sessionId,
    staleMs: Math.round(now - run.lastWorldFreshAtMs),
    tabHidden: tabIsHidden(),
  })
  void sess
    .reconnect()
    .then(() => {
      if (run.closed) return
      run.setTransport(sess.transportKind)
    })
    .catch((err: unknown) => {
      if (run.closed) return
      const message = err instanceof Error ? err.message : String(err)
      event('networking', 'game_world_reconnect_failed', {
        [SESSION_ID_ATTR]: run.sessionId,
        message,
      })
      run.setTransport(null)
    })
    .finally(() => {
      run.reconnectInFlight = false
    })
}

export function requestResync(
  run: WorldRun,
  now: number,
  reason: string,
): void {
  if (!worldStreamStale(run, now)) return
  maybeReconnectStaleWorld(run, now)
  const sess = run.sessionRef.current
  if (!sess || now - run.lastResyncRequestAtMs < RESYNC_COOLDOWN_MS) return
  run.lastResyncRequestAtMs = now
  sess.sendResync(run.lastAppliedWorldTickId, run.lastAppliedBoardRev)
  event('networking', 'game_world_stream_stale', {
    [SESSION_ID_ATTR]: run.sessionId,
    reason,
    staleMs: Math.round(now - run.lastWorldFreshAtMs),
    tabHidden: tabIsHidden(),
  })
}
