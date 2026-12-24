import { useSyncExternalStore } from 'react'
import {
  setTelemetrySendEnabled,
  subscribeTelemetrySendEnabled,
  telemetrySendEnabled,
} from '../../otel/index.ts'
import { useI18n } from '../i18n/useI18n.ts'

export function TelemetryOptIn({ className }: { className?: string }) {
  const { messages } = useI18n()
  const enabled = useSyncExternalStore(
    subscribeTelemetrySendEnabled,
    telemetrySendEnabled,
    () => false,
  )
  return (
    <label className={className ?? 'field field--check'}>
      <input
        type="checkbox"
        checked={enabled}
        onChange={(event) => setTelemetrySendEnabled(event.target.checked)}
      />
      <span>{messages.play.sendTelemetry}</span>
    </label>
  )
}
