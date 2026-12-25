import {
  event,
  flushOtelTraces,
  SESSION_ID_ATTR,
  setTelemetrySink,
} from '../../otel/index.ts'
import {
  documentHasFocus,
  playWindowInactive,
  subscribeTabVisibility,
  tabIsHidden,
  tabVisibilityState,
} from '../../core/tabVisibility.ts'
import { stopPlayUnfocusedKeepalive } from '../../core/playUnfocusedKeepalive.ts'
import {
  boardsEqual,
  cursorsEqual,
  sameStrings,
} from '../../world/paintState/index.ts'
import type { Placement } from '../../world/placement/index.ts'
import { publishLinkStall } from './linkStall.ts'
import { cancelMergeGate } from './mergeGate.ts'
import { observeRemotePaint } from './paintObserve.ts'
import { paintParkingAndFrame } from './paintFrame.ts'
import type { WorldRun } from './runtime.ts'

const UNTANGLE_PAINT_MS = 20

function untanglePaintRest(
  run: WorldRun,
  resting: Placement[],
  now: number,
): Placement[] {
  const from = run.untanglePaintFrom
  if (!run.untangleAnimating || !from || from.length !== resting.length) {
    return resting
  }
  const t = Math.min(
    1,
    Math.max(0, (now - run.untanglePaintAtMs) / UNTANGLE_PAINT_MS),
  )
  if (t >= 1) return resting
  return resting.map((piece, index) => {
    const start = from[index]
    if (!start || start.id !== piece.id) return piece
    return {
      ...piece,
      x: start.x + (piece.x - start.x) * t,
      y: start.y + (piece.y - start.y) * t,
    }
  })
}

const PAINT_BACKUP_FOCUSED_MS = 50
const PAINT_BACKUP_UNFOCUSED_VISIBLE_MS = 33
const PAINT_BACKUP_HIDDEN_MS = 250

export function startWorldPaint(
  run: WorldRun,
  input: { dispose: () => void },
  stopRelayKeepalive: (() => void) | undefined,
): () => void {
  let rafId = 0
  let paintBackup = 0
  let exportKeepalive = 0
  let lastPaintAt = performance.now()

  const paint = () => {
    if (run.closed) return
    const resting = run.restingRef.current
    if (!run.builtRef.current || !resting) return
    const now = performance.now()
    const dtSec = (now - lastPaintAt) / 1000
    lastPaintAt = now
    run.sessionRef.current?.flushHiddenCoalescedTicksIfDue(now)
    run.maybeRequestResync(now, 'paint')
    publishLinkStall(run, now)
    const paintedRest = untanglePaintRest(run, resting, now)
    const frame = paintParkingAndFrame(run, paintedRest, now, dtSec)
    observeRemotePaint(run, frame, now)
    run.setCursors((prev) =>
      cursorsEqual(prev, frame.cursors) ? prev : frame.cursors,
    )
    run.setRaisedGroups((prev) =>
      sameStrings(prev, frame.raisedGroups) ? prev : frame.raisedGroups,
    )
    run.setView((prev) =>
      prev && boardsEqual(prev, frame.placements) ? prev : frame.placements,
    )
  }

  const schedulePaintBackup = () => {
    window.clearTimeout(paintBackup)
    if (run.closed) return
    const delay = tabIsHidden()
      ? PAINT_BACKUP_HIDDEN_MS
      : playWindowInactive()
        ? PAINT_BACKUP_UNFOCUSED_VISIBLE_MS
        : PAINT_BACKUP_FOCUSED_MS
    paintBackup = window.setTimeout(() => {
      if (run.closed) return
      paint()
      schedulePaintBackup()
    }, delay)
  }

  const tick = () => {
    if (run.closed) return
    paint()
    rafId = window.requestAnimationFrame(tick)
  }
  rafId = window.requestAnimationFrame(tick)
  schedulePaintBackup()

  const OTEL_EXPORT_UNFOCUSED_MS = 2000

  const emitFocusState = (reason: string) => {
    event('bootstrap', 'game_tab_focus', {
      [SESSION_ID_ATTR]: run.sessionId,
      reason,
      hidden: tabIsHidden(),
      hasFocus: documentHasFocus(),
      visibilityState: tabVisibilityState(),
    })
  }

  const pulseOtelExport = () => {
    window.clearTimeout(exportKeepalive)
    if (run.closed) return
    if (playWindowInactive()) {
      const now = performance.now()
      event('bootstrap', 'game_otel_export_pulse', {
        [SESSION_ID_ATTR]: run.sessionId,
        hidden: tabIsHidden(),
        hasFocus: documentHasFocus(),
        msSinceLastTick:
          run.lastWorldFreshAtMs > 0
            ? Math.round(now - run.lastWorldFreshAtMs)
            : undefined,
      })
      void flushOtelTraces()
      if (import.meta.env.DEV) {
        void import('../../dev/otelDiagLog.ts').then(({ otelDiagLog }) =>
          otelDiagLog('export_pulse', {
            msSinceLastTick:
              run.lastWorldFreshAtMs > 0
                ? Math.round(now - run.lastWorldFreshAtMs)
                : undefined,
          }),
        )
      }
    }
    exportKeepalive = window.setTimeout(
      pulseOtelExport,
      OTEL_EXPORT_UNFOCUSED_MS,
    )
  }
  pulseOtelExport()

  const unsubTabVisibility = subscribeTabVisibility(() => {
    emitFocusState('visibility')
    if (!playWindowInactive()) {
      run.maybeRequestResync(performance.now(), 'focus')
      void flushOtelTraces()
    }
    schedulePaintBackup()
  })

  return () => {
    run.closed = true
    cancelMergeGate(run.mergeGate)
    run.packetRepair?.stop()
    stopRelayKeepalive?.()
    stopPlayUnfocusedKeepalive()
    unsubTabVisibility()
    window.clearTimeout(exportKeepalive)
    window.clearTimeout(paintBackup)
    input.dispose()
    window.cancelAnimationFrame(rafId)
    run.remoteCursorSmoothRef.current.clear()
    run.remotePresentationRef.current.clear()
    setTelemetrySink(null)
    run.session.close()
    run.sessionRef.current = null
    run.setTransport(null)
    run.setLinkStallSeconds(null)
    run.api.current = {
      reportPointer: () => {},
      reportPointerGone: () => {},
      reportDrag: () => {},
      reportRotate: () => {},
      reportDragEnd: () => {},
      reportDragCancel: () => {},
    }
  }
}
