import { event, SESSION_ID_ATTR } from '../../otel/index.ts'
import type { Placement } from '../../world/placement/index.ts'
import { composePaintFrame } from '../../world/paintState/index.ts'
import { WORLD_TICK_STALE_MS } from './constants.ts'
import type { WorldRun } from './runtime.ts'

export function paintParkingAndFrame(
  run: WorldRun,
  resting: Placement[],
  now: number,
  dtSec: number,
) {
  if (run.remoteSync.usesRepairedPresentation) {
    const streamStale = run.worldStreamStaleMs(now)

    const shouldPark = (playerId: string) =>
      streamStale || Boolean(run.remoteMotionStaleRef.current.get(playerId))

    for (const [id, phase] of run.remotePresentationRef.current) {
      if (phase.kind !== 'tracking' && phase.kind !== 'holding') continue
      if (!shouldPark(id)) continue
      const auth =
        run.authoritativeWireRef.current.get(id) ??
        run.remoteCursorRef.current.get(id)
      const smooth = run.remoteCursorSmoothRef.current.get(id)
      if (!auth || auth.hide || !smooth) continue
      const painted = smooth.paintedPose()
      if (!painted) continue
      run.remotePresentationRef.current.set(id, {
        kind: 'parking',
        parkX: (painted.x + auth.x) / 2,
        parkY: (painted.y + auth.y) / 2,
        wireX: auth.x,
        wireY: auth.y,
      })
      const lastPark = run.lastParkingOtelAt.get(id) ?? 0
      if (now - lastPark >= WORLD_TICK_STALE_MS) {
        run.lastParkingOtelAt.set(id, now)
        event('presentation', 'game_presentation_parking', {
          [SESSION_ID_ATTR]: run.sessionId,
          remotePlayerId: id,
          staleMs: Math.round(now - run.lastWorldFreshAtMs),
          serverMotionStale: Boolean(run.remoteMotionStaleRef.current.get(id)),
          streamStale,
          parkX: Math.round(((painted.x + auth.x) / 2) * 10) / 10,
          parkY: Math.round(((painted.y + auth.y) / 2) * 10) / 10,
          wireX: Math.round(auth.x * 10) / 10,
          wireY: Math.round(auth.y * 10) / 10,
          paintedX: Math.round(painted.x * 10) / 10,
          paintedY: Math.round(painted.y * 10) / 10,
        })
      }
    }

    for (const [id, phase] of run.remotePresentationRef.current) {
      if (phase.kind !== 'parking') continue
      if (shouldPark(id)) continue
      run.remotePresentationRef.current.set(
        id,
        run.remoteHeldRef.current.has(id)
          ? { kind: 'holding' }
          : { kind: 'tracking' },
      )
    }
  }

  const local = run.localDragRef.current
  const frame = composePaintFrame({
    resting,
    remoteCursors: run.remoteCursorRef.current,
    remoteCursorSmooth: run.remoteCursorSmoothRef.current,
    remoteHeld: run.remoteHeldRef.current,
    presentation: run.remotePresentationRef.current,
    localClaimedGroup: local?.claimed ? local.group : null,
    peerNames: run.peerNamesRef.current,
    fallbackName: run.fallbackNameRef.current,
    dtSec,
    now,
  })

  for (const pe of frame.presentationEvents) {
    event('presentation', 'game_presentation_phase', {
      [SESSION_ID_ATTR]: run.sessionId,
      remotePlayerId: pe.playerId,
      syncProfile: run.remoteSync.profile,
      phase: pe.name,
      gapPx: Math.round(pe.gapPx * 10) / 10,
    })
  }

  return frame
}
