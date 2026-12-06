/**
 * OTLP / OpenObserve span attribute keys — snake_case, no dots.
 * See `dev/otel-attrs.md`.
 */
/** OpenObserve `operation_name` — dots → underscores. */
export function normalizeOtelOperationName(name: string): string {
  return name.replaceAll('.', '_')
}

export function normalizeOtelAttrKey(key: string): string {
  const noDots = key.replaceAll('.', '_')
  return noDots
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
}
