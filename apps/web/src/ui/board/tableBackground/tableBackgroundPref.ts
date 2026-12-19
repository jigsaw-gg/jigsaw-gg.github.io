import { SUGGESTED_EXTRA_COUNT } from './suggestClothColors.ts'

const STORAGE_KEY = 'jigsaw-table-background'
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

/** 1-based index into the extra suggested cloths. Absent uses the contrast color. */
export type SuggestedVariant = 1 | 2 | 3 | 4 | 5 | 6

export type TableBackgroundPref =
  | { mode: 'neural'; customColor?: string }
  | { mode: 'adaptive'; customColor?: string }
  | {
      mode: 'solid'
      source: 'suggested'
      variant?: SuggestedVariant
      customColor?: string
    }
  | { mode: 'solid'; source: 'custom'; color: string }

/** Last picked custom cloth, including while Suggested or Neural is active. */
export function rememberedCustomColor(
  pref: TableBackgroundPref,
): string | undefined {
  if (pref.mode === 'solid' && pref.source === 'custom') return pref.color
  return pref.customColor
}

export type ImageContrast =
  | { status: 'loading' }
  | { status: 'ready'; sampledHex: string; contrastHex: string }
  | { status: 'failed' }

export type TableFieldStyle = {
  backgroundColor: string
  backgroundImage: 'none'
}

export function readTableBackgroundPref(): TableBackgroundPref {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { mode: 'adaptive' }
    return parsePref(JSON.parse(raw) as unknown) ?? { mode: 'adaptive' }
  } catch {
    return { mode: 'adaptive' }
  }
}

export function writeTableBackgroundPref(pref: TableBackgroundPref): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(pref))
  } catch {
    // Private mode or a full disk leaves the choice for this visit only.
  }
}

/** Solid cloth when one is chosen and its color is known. Neural stays on the stylesheet. */
export function tableFieldStyle(
  pref: TableBackgroundPref,
  contrast: ImageContrast,
  extras: readonly string[] = [],
): TableFieldStyle | undefined {
  if (pref.mode !== 'solid') return undefined
  if (pref.source === 'custom') {
    return { backgroundColor: pref.color, backgroundImage: 'none' }
  }
  const extra = pref.variant ? extras[pref.variant - 1] : undefined
  if (extra) return { backgroundColor: extra, backgroundImage: 'none' }
  if (contrast.status === 'ready') {
    return { backgroundColor: contrast.contrastHex, backgroundImage: 'none' }
  }
  return undefined
}

function optionalHex(value: unknown): string | undefined {
  if (typeof value === 'string' && HEX_COLOR.test(value))
    return value.toLowerCase()
  return undefined
}

function optionalVariant(value: unknown): SuggestedVariant | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined
  if (value < 1 || value > SUGGESTED_EXTRA_COUNT) return undefined
  return value as SuggestedVariant
}

function parsePref(value: unknown): TableBackgroundPref | null {
  if (!value || typeof value !== 'object') return null
  const record = value as {
    mode?: unknown
    source?: unknown
    color?: unknown
    customColor?: unknown
    variant?: unknown
  }
  const customColor = optionalHex(record.customColor)
  if (record.mode === 'neural') {
    return customColor ? { mode: 'neural', customColor } : { mode: 'neural' }
  }
  if (record.mode === 'adaptive') {
    return customColor
      ? { mode: 'adaptive', customColor }
      : { mode: 'adaptive' }
  }
  if (record.mode !== 'solid') return null
  if (record.source === 'suggested') {
    const variant = optionalVariant(record.variant)
    if (variant && customColor) {
      return { mode: 'solid', source: 'suggested', variant, customColor }
    }
    if (variant) return { mode: 'solid', source: 'suggested', variant }
    return customColor
      ? { mode: 'solid', source: 'suggested', customColor }
      : { mode: 'solid', source: 'suggested' }
  }
  if (
    record.source === 'custom' &&
    typeof record.color === 'string' &&
    HEX_COLOR.test(record.color)
  ) {
    return {
      mode: 'solid',
      source: 'custom',
      color: record.color.toLowerCase(),
    }
  }
  return null
}
