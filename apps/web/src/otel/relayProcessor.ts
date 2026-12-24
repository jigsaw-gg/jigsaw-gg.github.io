import { ProtobufTraceSerializer } from '@opentelemetry/otlp-transformer'
import type { ReadableSpan, SpanProcessor } from '@opentelemetry/sdk-trace'
import { telemetrySendEnabled, telemetrySink } from './consent.ts'

const BUFFER_MS = 20_000
const EXPORT_DELAY_MS = 1000
const MAX_BATCH = 64
const MAX_PAYLOAD_BYTES = 512 * 1024

type BufferedSpan = {
  span: ReadableSpan
  endedAtMs: number
}

/**
 * Keep the last 20 s of finished spans. Export OTLP protobuf batches on the
 * play input stream only while the player has opted in and a sink is bound.
 */
export class RelaySpanProcessor implements SpanProcessor {
  private readonly buffer: BufferedSpan[] = []
  private timer: ReturnType<typeof setTimeout> | 0 = 0
  private exporting = false

  onStart(): void {}

  onEnd(span: ReadableSpan): void {
    const now = Date.now()
    this.prune(now)
    this.buffer.push({ span, endedAtMs: now })
    if (telemetrySendEnabled()) this.flushSoon(false)
  }

  forceFlush(): Promise<void> {
    this.flushNow()
    return Promise.resolve()
  }

  shutdown(): Promise<void> {
    this.flushNow()
    this.buffer.length = 0
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = 0
    }
    return Promise.resolve()
  }

  flushSoon(immediate: boolean): void {
    if (immediate) {
      this.flushNow()
      return
    }
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = 0
      this.flushNow()
    }, EXPORT_DELAY_MS)
  }

  private prune(now: number): void {
    const cutoff = now - BUFFER_MS
    while (this.buffer.length > 0 && this.buffer[0]!.endedAtMs < cutoff) {
      this.buffer.shift()
    }
  }

  private flushNow(): void {
    if (this.exporting) return
    const sink = telemetrySink()
    if (!telemetrySendEnabled() || !sink) return
    this.prune(Date.now())
    if (this.buffer.length === 0) return
    this.exporting = true
    try {
      while (this.buffer.length > 0 && telemetrySendEnabled()) {
        const currentSink = telemetrySink()
        if (!currentSink) break
        const batch = this.buffer.splice(0, MAX_BATCH).map((row) => row.span)
        const bytes = ProtobufTraceSerializer.serializeRequest(batch)
        if (!bytes || bytes.byteLength === 0) continue
        if (bytes.byteLength > MAX_PAYLOAD_BYTES) continue
        const sent = currentSink(bytes)
        if (!sent) {
          const now = Date.now()
          for (let i = batch.length - 1; i >= 0; i -= 1) {
            this.buffer.unshift({ span: batch[i]!, endedAtMs: now })
          }
          break
        }
      }
    } finally {
      this.exporting = false
    }
  }
}
