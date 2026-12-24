import { parseEnabledCategories, type OtelCategory } from './categories.ts'

export type OtelConfig = {
  enabledFor: Set<OtelCategory> | 'all'
}

function readEnv(name: keyof ImportMetaEnv): string {
  const raw = import.meta.env[name]
  if (typeof raw !== 'string') return ''
  const value = raw.trim()
  if (value === '' || value === 'undefined' || value === 'null') return ''
  return value
}

/**
 * Browser traces no longer carry OpenObserve credentials. Category filtering
 * still comes from `OTEL_ENABLED_FOR` in local / worktree builds. Production
 * inlines an empty value, which enables every category after opt-in.
 */
export function readOtelConfig(): OtelConfig {
  return {
    enabledFor: parseEnabledCategories(readEnv('VITE_OTEL_ENABLED_FOR')),
  }
}
