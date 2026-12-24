import { context, trace } from '@opentelemetry/api'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { StackContextManager, TracerProvider } from '@opentelemetry/sdk-trace'
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions'
import {
  TAB_ID_ATTR,
  WEB_COMMIT_SHA_ATTR,
  WEB_FILES_SHA_ATTR,
} from './attrs.ts'
import {
  buildMetaAttributes,
  WEB_COMMIT_SHA,
  WEB_FILES_SHA,
} from './buildMeta.ts'
import { TAB_ID } from './context.ts'
import { spanDetails } from './details.ts'
import { toOtelAttributes } from './handle.ts'
import { bindTelemetryFlush, telemetrySendEnabled } from './consent.ts'
import { RelaySpanProcessor } from './relayProcessor.ts'

const SERVICE_NAME = 'jigsaw_gg'

/**
 * Browser SDK. Spans stay in a short buffer and leave through the play
 * input stream after opt-in (local / worktree starts opted in).
 */
export function startOtelSdk(): TracerProvider {
  const processor = new RelaySpanProcessor()
  bindTelemetryFlush(() => {
    if (telemetrySendEnabled()) processor.flushSoon(true)
  })

  const resourceAttrs: Record<string, string> = {
    [ATTR_SERVICE_NAME]: SERVICE_NAME,
    [TAB_ID_ATTR]: TAB_ID,
  }
  if (WEB_COMMIT_SHA) resourceAttrs[WEB_COMMIT_SHA_ATTR] = WEB_COMMIT_SHA
  if (WEB_FILES_SHA) resourceAttrs[WEB_FILES_SHA_ATTR] = WEB_FILES_SHA

  const provider = new TracerProvider({
    resource: resourceFromAttributes(resourceAttrs),
    spanProcessors: [processor],
  })

  const contextManager = new StackContextManager()
  context.setGlobalContextManager(contextManager)
  contextManager.enable()
  trace.setGlobalTracerProvider(provider)

  const tracer = trace.getTracer(SERVICE_NAME)
  const startupAttrs = { [TAB_ID_ATTR]: TAB_ID, ...buildMetaAttributes() }
  const attrs = toOtelAttributes({
    ...startupAttrs,
    ...spanDetails('otel_startup', startupAttrs),
  })
  const span = tracer.startSpan('otel_startup', { attributes: attrs })
  span.end()
  return provider
}

export function getTracer() {
  return trace.getTracer(SERVICE_NAME)
}
