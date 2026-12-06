import { context, trace } from '@opentelemetry/api'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { resourceFromAttributes } from '@opentelemetry/resources'
import {
  BatchSpanProcessor,
  StackContextManager,
  TracerProvider,
} from '@opentelemetry/sdk-trace'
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
import { openobserveOtlpHeaders, type OtelConfig } from './config.ts'
import { TAB_ID } from './context.ts'
import { spanDetails } from './details.ts'
import { toOtelAttributes } from './handle.ts'

const SERVICE_NAME = 'jigsaw-gg'

/**
 * Loaded only when an OTLP endpoint is configured (never in production /
 * GitHub Pages builds). Callers must not import this module statically.
 */
export function startOtelSdk(config: OtelConfig): TracerProvider {
  const exporter = new OTLPTraceExporter({
    url: config.endpoint,
    headers: openobserveOtlpHeaders(config.username, config.password),
  })

  const resourceAttrs: Record<string, string> = {
    [ATTR_SERVICE_NAME]: SERVICE_NAME,
    [TAB_ID_ATTR]: TAB_ID,
  }
  if (WEB_COMMIT_SHA) resourceAttrs[WEB_COMMIT_SHA_ATTR] = WEB_COMMIT_SHA
  if (WEB_FILES_SHA) resourceAttrs[WEB_FILES_SHA_ATTR] = WEB_FILES_SHA

  const provider = new TracerProvider({
    resource: resourceFromAttributes(resourceAttrs),
    spanProcessors: [
      new BatchSpanProcessor({
        exporter,
        scheduledDelayMillis: 1000,
        maxExportBatchSize: 64,
      }),
    ],
  })

  const contextManager = new StackContextManager()
  context.setGlobalContextManager(contextManager)
  contextManager.enable()
  trace.setGlobalTracerProvider(provider)

  // Smoke span so OpenObserve shows the service before other traffic.
  const tracer = trace.getTracer(SERVICE_NAME)
  const startupAttrs = { [TAB_ID_ATTR]: TAB_ID, ...buildMetaAttributes() }
  const attrs = toOtelAttributes({
    ...startupAttrs,
    ...spanDetails('otel.startup', startupAttrs),
  })
  const span = tracer.startSpan('otel.startup', { attributes: attrs })
  span.end()
  void provider.forceFlush().catch(() => {
    /* OTEL is optional — never fail the app on export errors. */
  })
  return provider
}

export function getTracer() {
  return trace.getTracer(SERVICE_NAME)
}
