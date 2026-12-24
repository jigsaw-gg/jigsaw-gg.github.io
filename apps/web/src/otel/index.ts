export {
  PLAYER_ID_ATTR,
  SESSION_ELAPSED_MS_ATTR,
  SESSION_ID_ATTR,
  TAB_ID_ATTR,
  TRANSPORT_ATTR,
} from './attrs.ts'
export type { OtelCategory } from './categories.ts'
export { OTEL_CATEGORIES } from './categories.ts'
export type { PlayTransportLabel } from './context.ts'
export {
  getPlayTransport,
  getPuzzleSessionId,
  setPlayTransport,
  setPuzzleSessionId,
  subscribePlayTransport,
  subscribePuzzleSessionId,
  TAB_ID,
} from './context.ts'
export type { OtelAttributes, OtelSpan } from './handle.ts'
export {
  setTelemetrySendEnabled,
  setTelemetrySink,
  subscribeTelemetrySendEnabled,
  telemetrySendEnabled,
} from './consent.ts'
export { flushOtelTraces, initOtel } from './init.ts'
export { event, otelConfigured, startSpan, withSpan } from './runtime.ts'
export {
  formatServerSessionTime,
  getServerSessionElapsedMs,
  getSessionTimeDisplay,
  setServerSessionElapsedMs,
  subscribeServerSessionClock,
  subscribeSessionTimeDisplay,
} from './sessionTime.ts'
