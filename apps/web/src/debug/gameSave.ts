/** Dev save file. The server writes the document; this only reads setup fields. */

export interface LoadedGameSave {
  raw: string
  imageUrl: string
  imageWidth: number
  imageHeight: number
  pieceCount: number
  seed: number
  rotationEnabled: boolean
}

function positiveInt(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    return null
  }
  return value
}

/** Enough of a save file to fill the new-puzzle form. The server re-checks it. */
export function parseGameSave(raw: string): LoadedGameSave | null {
  let data: unknown
  try {
    data = JSON.parse(raw) as unknown
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null) return null
  const doc = data as Record<string, unknown>
  if (doc.version !== 1) return null
  if (typeof doc.setup !== 'object' || doc.setup === null) return null
  if (!Array.isArray(doc.groups) || !Array.isArray(doc.pieces)) return null
  const setup = doc.setup as Record<string, unknown>
  if (typeof setup.imageUrl !== 'string' || setup.imageUrl.trim() === '') {
    return null
  }
  const imageWidth = positiveInt(setup.imageWidth)
  const imageHeight = positiveInt(setup.imageHeight)
  const pieceCount = positiveInt(setup.pieceCount)
  const seed = setup.seed
  if (imageWidth === null || imageHeight === null || pieceCount === null) {
    return null
  }
  if (
    typeof seed !== 'number' ||
    !Number.isInteger(seed) ||
    seed < 0 ||
    seed > 0xffffffff
  ) {
    return null
  }
  return {
    raw,
    imageUrl: setup.imageUrl.trim(),
    imageWidth,
    imageHeight,
    pieceCount,
    seed: seed >>> 0,
    rotationEnabled: setup.rotationEnabled === true,
  }
}

export function downloadTextFile(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename || 'jigsaw-save.json'
  link.click()
  URL.revokeObjectURL(url)
}
