import type { DetailAttrs } from './detailFormat.ts'
import { fillLobbyDetails } from './detailLobby.ts'
import { fillLocalPlayDetails } from './detailLocalPlay.ts'
import { fillPresentationDetails } from './detailPresentation.ts'
import { fillSessionDetails } from './detailSession.ts'

type OtelAttributes = Record<string, string | number | boolean | undefined>

export type { DetailAttrs } from './detailFormat.ts'

/** Human-readable OpenObserve table columns — see `dev/otel-attrs.md`. */
export function spanDetails(
  operationName: string,
  attrs: OtelAttributes | DetailAttrs,
): Record<string, string> {
  const out: Record<string, string> = {}
  const put = (slot: 1 | 2 | 3, value: string | undefined) => {
    if (value === undefined || value === '') return
    out[`details_${slot}`] = value
  }
  const a = attrs as DetailAttrs
  if (fillLobbyDetails(operationName, a, put)) return out
  if (fillSessionDetails(operationName, a, put)) return out
  if (fillPresentationDetails(operationName, a, put)) return out
  if (fillLocalPlayDetails(operationName, a, put)) return out
  put(1, operationName)
  return out
}

export function mergeSpanDetails(
  operationName: string,
  attrs: OtelAttributes | DetailAttrs,
): Record<string, string | number | boolean> {
  const base = { ...attrs }
  const cleaned = Object.fromEntries(
    Object.entries(base).filter(([, v]) => v !== undefined),
  ) as Record<string, string | number | boolean>
  return { ...cleaned, ...spanDetails(operationName, cleaned) }
}
