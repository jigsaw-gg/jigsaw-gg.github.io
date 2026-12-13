import { event, SESSION_ID_ATTR } from '../../otel/index.ts'
import { playWindowInactive, tabIsHidden } from '../../core/tabVisibility.ts'
import {
  RESYNC_COOLDOWN_MS,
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

export function requestResync(
  run: WorldRun,
  now: number,
  reason: string,
): void {
  if (!worldStreamStale(run, now)) return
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
