/** User-drawn piece cuts. A version-1 file stores the grid and the strokes. */

export interface CutPoint {
  x: number
  y: number
}

export interface CutDrawing {
  cols: number
  rows: number
  cuts: CutPoint[][]
}

const MAX_AXIS = 48
const MAX_STROKES = 4_000
const MAX_POINTS = 8_000

const LAYOUT_RE = /^(\d+)\s*[x×*]\s*(\d+)$/i

export function parseLayout(
  value: string,
): { cols: number; rows: number } | null {
  const match = LAYOUT_RE.exec(value.trim())
  if (!match) return null
  const cols = Number(match[1])
  const rows = Number(match[2])
  if (!validAxis(cols) || !validAxis(rows)) return null
  return { cols, rows }
}

export function serializeCuts(drawing: CutDrawing): string {
  return `${JSON.stringify(
    {
      version: 1,
      cols: drawing.cols,
      rows: drawing.rows,
      cuts: drawing.cuts.map((stroke) =>
        stroke.map((point) => ({
          x: round4(point.x),
          y: round4(point.y),
        })),
      ),
    },
    null,
    2,
  )}\n`
}

export function parseCuts(text: string): CutDrawing | null {
  let data: unknown
  try {
    data = JSON.parse(text) as unknown
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null) return null
  const doc = data as Record<string, unknown>
  if (doc.version !== 1) return null
  if (!validAxis(doc.cols) || !validAxis(doc.rows)) return null
  if (!Array.isArray(doc.cuts) || doc.cuts.length > MAX_STROKES) return null
  const cuts: CutPoint[][] = []
  for (const stroke of doc.cuts) {
    const points = parseStroke(stroke)
    if (!points) return null
    if (points.length >= 2) cuts.push(points)
  }
  return { cols: doc.cols, rows: doc.rows, cuts }
}

export function downloadCutsFile(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

function parseStroke(value: unknown): CutPoint[] | null {
  if (!Array.isArray(value) || value.length > MAX_POINTS) return null
  const points: CutPoint[] = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null) return null
    const point = item as Record<string, unknown>
    if (typeof point.x !== 'number' || typeof point.y !== 'number') return null
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null
    points.push({ x: clamp01(point.x), y: clamp01(point.y) })
  }
  return points
}

function validAxis(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_AXIS
  )
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000
}
