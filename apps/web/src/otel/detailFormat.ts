import { PLAYER_ID_ATTR, SESSION_ID_ATTR, TAB_ID_ATTR } from './attrs.ts'
import { normalizeOtelAttrKey } from './keys.ts'

export type DetailAttrs = Record<string, string | number | boolean | undefined>

export type DetailPut = (slot: 1 | 2 | 3, value: string | undefined) => void

function attrValue(
  attrs: DetailAttrs,
  key: string,
): string | number | boolean | undefined {
  const normalized = normalizeOtelAttrKey(key)
  return attrs[normalized] ?? attrs[key]
}

export function str(attrs: DetailAttrs, key: string): string | undefined {
  const v = attrValue(attrs, key)
  if (v === undefined) return undefined
  const text = String(v)
  return text === '' ? undefined : text
}

export function num(attrs: DetailAttrs, key: string): number | undefined {
  const v = attrValue(attrs, key)
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

export function flag(attrs: DetailAttrs, key: string): boolean | undefined {
  const v = attrValue(attrs, key)
  return typeof v === 'boolean' ? v : undefined
}

export function pairXY(
  attrs: DetailAttrs,
  xKey: string,
  yKey: string,
): string | undefined {
  const x = num(attrs, xKey)
  const y = num(attrs, yKey)
  if (x === undefined || y === undefined) return undefined
  return `(${x}, ${y})`
}

export function session(attrs: DetailAttrs): string | undefined {
  return str(attrs, SESSION_ID_ATTR)
}

export function player(attrs: DetailAttrs): string | undefined {
  return str(attrs, PLAYER_ID_ATTR)
}

export function tab(attrs: DetailAttrs): string | undefined {
  return str(attrs, TAB_ID_ATTR)
}
