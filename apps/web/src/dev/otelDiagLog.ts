import { documentHasFocus, tabIsHidden } from '../core/tabVisibility.ts'
import { TAB_ID } from '../otel/context.ts'

/** Dev-only: lines land in repo `tmp/browser.log` via `browserLog.ts` (port-tagged). */
export function otelDiagLog(
  kind: string,
  detail: Record<string, string | number | boolean | undefined>,
): void {
  if (!import.meta.env.DEV) return
  const parts = [
    `otel.diag ${kind}`,
    `tabId=${TAB_ID}`,
    `hasFocus=${documentHasFocus()}`,
    `hidden=${tabIsHidden()}`,
    ...Object.entries(detail)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => `${k}=${v}`),
  ]
  console.info(parts.join(' '))
}
