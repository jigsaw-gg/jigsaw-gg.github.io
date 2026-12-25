import { event, SESSION_ID_ATTR } from '../../otel/index.ts'
import { WORLD_LINK_STALL_MS } from './constants.ts'
import type { WorldRun } from './runtime.ts'

export function noteLiveWorld(run: WorldRun, now: number): void {
  run.lastLiveWorldAtMs = now
}

function liveWorldAnchorMs(run: WorldRun): number {
  return run.lastLiveWorldAtMs > 0
    ? run.lastLiveWorldAtMs
    : run.worldSessionStartedAtMs
}

export function linkStallMs(run: WorldRun, now: number): number {
  return Math.max(0, now - liveWorldAnchorMs(run))
}

function maybeFallbackToWebsocket(run: WorldRun, now: number): void {
  const sess = run.sessionRef.current
  if (!sess || run.closed) return
  if (!sess.websocketForced) {
    sess.preferWebsocket()
    event('networking', 'game_play_websocket_fallback', {
      [SESSION_ID_ATTR]: run.sessionId,
      stallMs: Math.round(linkStallMs(run, now)),
      transport: sess.transportKind ?? 'none',
    })
  }
  if (sess.transportKind === 'websocket') {
    run.websocketFallbackReconnectStarted = true
    return
  }
  if (sess.transportKind !== 'webtransport') return
  if (run.websocketFallbackReconnectStarted) return
  run.websocketFallbackReconnectStarted = true
  run.reconnectInFlight = true
  run.lastReconnectAtMs = now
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

/** Publish integer stall seconds and, after 2 s, pin the session to WebSocket. */
export function publishLinkStall(run: WorldRun, now: number): void {
  const stallMs = linkStallMs(run, now)
  const seconds =
    stallMs >= WORLD_LINK_STALL_MS ? Math.floor(stallMs / 1000) : null
  const wasStalled = run.publishedLinkStallSeconds !== null
  if (run.publishedLinkStallSeconds !== seconds) {
    run.publishedLinkStallSeconds = seconds
    run.setLinkStallSeconds(seconds)
  }
  const sess = run.sessionRef.current
  if (
    seconds === null &&
    sess?.transportKind === 'webtransport' &&
    !sess.websocketForced
  ) {
    run.websocketFallbackReconnectStarted = false
  }
  if (seconds !== null) maybeFallbackToWebsocket(run, now)
  if (wasStalled && seconds === null) {
    const sess = run.sessionRef.current
    if (sess && !run.closed) {
      sess.sendResync(run.lastAppliedWorldTickId, run.lastAppliedBoardRev)
      event('networking', 'game_resync_send', {
        [SESSION_ID_ATTR]: run.sessionId,
        reason: 'stall-recovered',
      })
    }
  }
}
