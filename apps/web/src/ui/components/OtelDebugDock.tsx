import { PreparedTestShortcuts } from './PreparedTestShortcuts.tsx'
import { OtelDebugOverlay } from './OtelDebugOverlay.tsx'

/** Fixed bottom-left dev widgets (prepared-test shortcuts + OTEL ids). */
export function OtelDebugDock() {
  return (
    <div className="otel-debug-dock">
      <PreparedTestShortcuts />
      <OtelDebugOverlay />
    </div>
  )
}
