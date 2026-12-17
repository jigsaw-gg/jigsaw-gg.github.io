const STORAGE_KEY = 'jigsaw-table-background'
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

export type TableBackgroundPref =
  | { mode: 'neural'; customColor?: string }
  | { mode: 'solid'; source: 'suggested'; customColor?: string }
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
    if (!raw) return { mode: 'neural' }
    return parsePref(JSON.parse(raw) as unknown) ?? { mode: 'neural' }
  } catch {
    return { mode: 'neural' }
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
): TableFieldStyle | undefined {
  if (pref.mode !== 'solid') return undefined
  if (pref.source === 'custom') {
    return { backgroundColor: pref.color, backgroundImage: 'none' }
  }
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

function parsePref(value: unknown): TableBackgroundPref | null {
  if (!value || typeof value !== 'object') return null
  const record = value as {
    mode?: unknown
    source?: unknown
    color?: unknown
    customColor?: unknown
  }
  const customColor = optionalHex(record.customColor)
  if (record.mode === 'neural') {
    return customColor ? { mode: 'neural', customColor } : { mode: 'neural' }
  }
  if (record.mode !== 'solid') return null
  if (record.source === 'suggested') {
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
