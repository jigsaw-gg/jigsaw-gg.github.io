import { event, PLAYER_ID_ATTR, SESSION_ID_ATTR } from '../../otel/index.ts'
import { MotionSender } from '../motion/sender.ts'
import type { SyncApi } from '../models.ts'
import {
  reportLocalDrag,
  reportLocalDragCancel,
  reportLocalDragEnd,
  reportLocalRotate,
  type DragContext,
} from './drag.ts'
import type {
  LocalInputOptions,
  LocalInputRefs,
  LocalInputSend,
} from './types.ts'

export function createLocalInputApi(
  sessionId: string,
  send: LocalInputSend,
  refs: LocalInputRefs,
  counters: { claim: { current: bigint }; merge: { current: bigint } },
  options?: LocalInputOptions,
): { api: SyncApi; dispose: () => void; resetDragSender: () => void } {
  const cursorSender = new MotionSender({
    tolerancePx: 1.75,
    minGapMs: 28,
    maxGapMs: 140,
    absoluteEveryMs: 0,
    ...options?.cursorMotion,
  })
  const dragSender = new MotionSender({
    tolerancePx: 1,
    minGapMs: 28,
    maxGapMs: 120,
    absoluteEveryMs: 0,
  })
  let cursorShown = false
  let stopTimer = 0
  const dragStopTimer = { id: 0 }
  const CURSOR_OTEL_MIN_MS = 50
  let lastLocalCursorOtelAt = 0
  const RELAY_UPLINK_MIN_MS = 8
  let lastRelayForcedUplinkAt = 0
  const dragCtx: DragContext = {
    send,
    refs,
    counters,
    dragSender,
    dragStopTimer,
  }

  const api: SyncApi = {
    reportPointer(x, y) {
      const now = performance.now()
      const forceRelay =
        options?.relayCursorUplink === true &&
        now - lastRelayForcedUplinkAt >= RELAY_UPLINK_MIN_MS
      if (forceRelay) lastRelayForcedUplinkAt = now
      const packet = cursorSender.observe({ x, y, t: now }, forceRelay)
      if (packet) {
        cursorShown = !packet.hide
        send.sendCursor(packet)
        if (now - lastLocalCursorOtelAt >= CURSOR_OTEL_MIN_MS) {
          lastLocalCursorOtelAt = now
          event('input', 'cursor_local', {
            [SESSION_ID_ATTR]: sessionId,
            [PLAYER_ID_ATTR]: refs.playerId(),
            x: Math.round(x * 10) / 10,
            y: Math.round(y * 10) / 10,
          })
        }
      }
      window.clearTimeout(stopTimer)
      stopTimer = window.setTimeout(() => {
        const anchor = cursorSender.flushAnchor()
        if (anchor) send.sendCursor(anchor)
      }, 70)
    },
    reportPointerGone() {
      window.clearTimeout(stopTimer)
      const packet = cursorSender.conceal()
      if (cursorShown || !packet.hide) send.sendCursor(packet)
      cursorShown = false
      event('input', 'cursor_local', {
        [SESSION_ID_ATTR]: sessionId,
        [PLAYER_ID_ATTR]: refs.playerId(),
        hide: true,
      })
    },
    reportDrag(placements, anchorId) {
      reportLocalDrag(dragCtx, placements, anchorId)
    },
    reportRotate(anchorId, quarterTurns) {
      reportLocalRotate(dragCtx, anchorId, quarterTurns)
    },
    reportDragEnd(placements) {
      reportLocalDragEnd(dragCtx, placements)
    },
    reportDragCancel() {
      reportLocalDragCancel(dragCtx)
    },
  }

  return {
    api,
    resetDragSender: () => dragSender.reset(),
    dispose: () => {
      window.clearTimeout(stopTimer)
      window.clearTimeout(dragStopTimer.id)
    },
  }
}
