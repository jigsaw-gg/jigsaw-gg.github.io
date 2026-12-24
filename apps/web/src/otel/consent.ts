type Listener = () => void

export type TelemetrySink = (otlpProtobuf: Uint8Array) => boolean

/** Local / worktree sessions start sending; production stays opt-in. */
let sendEnabled = import.meta.env.DEV
let sink: TelemetrySink | null = null
const sendListeners = new Set<Listener>()
let onSinkOrSendChanged: (() => void) | null = null

export function telemetrySendEnabled(): boolean {
  return sendEnabled
}

export function telemetrySink(): TelemetrySink | null {
  return sink
}

export function setTelemetrySendEnabled(enabled: boolean): void {
  if (sendEnabled === enabled) return
  sendEnabled = enabled
  for (const listener of sendListeners) listener()
  onSinkOrSendChanged?.()
}

export function subscribeTelemetrySendEnabled(listener: Listener): () => void {
  sendListeners.add(listener)
  return () => {
    sendListeners.delete(listener)
  }
}

export function setTelemetrySink(next: TelemetrySink | null): void {
  sink = next
  onSinkOrSendChanged?.()
}

/** SDK binds this so a late opt-in or play connect flushes the buffer. */
export function bindTelemetryFlush(listener: (() => void) | null): void {
  onSinkOrSendChanged = listener
}
