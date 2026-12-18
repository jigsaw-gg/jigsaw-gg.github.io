export function chooseGrid(
  pieceCount: number,
  imageWidth: number,
  imageHeight: number,
): { cols: number; rows: number } {
  const count = Math.floor(pieceCount)
  if (
    !Number.isFinite(count) ||
    count < 1 ||
    !(imageWidth > 0) ||
    !(imageHeight > 0)
  ) {
    return { cols: 1, rows: 1 }
  }

  // Square whose area is the picture divided by the requested count.
  const side = Math.sqrt((imageWidth * imageHeight) / count)
  const idealCols = imageWidth / side
  const idealRows = imageHeight / side
  const colsRounded = Math.max(1, Math.round(idealCols))
  const rowsRounded = Math.max(1, Math.round(idealRows))

  // Best square pieces for this column count, and for this row count.
  const fromCols = {
    cols: colsRounded,
    rows: squarestRows(colsRounded, imageWidth, imageHeight),
  }
  const fromRows = {
    cols: squarestCols(rowsRounded, imageWidth, imageHeight),
    rows: rowsRounded,
  }
  const colsKey = gridKey(
    fromCols.cols,
    fromCols.rows,
    imageWidth,
    imageHeight,
    count,
    idealCols,
    idealRows,
  )
  const rowsKey = gridKey(
    fromRows.cols,
    fromRows.rows,
    imageWidth,
    imageHeight,
    count,
    idealCols,
    idealRows,
  )
  return betterGrid(rowsKey, colsKey) ? fromRows : fromCols
}

/**
 * Smallest piece count `chooseGrid` can actually produce that is at least
 * `pieceCount`. Returns `pieceCount` when that count is already reachable.
 */
export function nextAllowedPieceCount(
  pieceCount: number,
  imageWidth: number,
  imageHeight: number,
): number | null {
  const count = Math.floor(pieceCount)
  if (
    !Number.isFinite(count) ||
    count < 1 ||
    !(imageWidth > 0) ||
    !(imageHeight > 0)
  ) {
    return null
  }

  let next: number | null = null
  const searchTo = Math.max(count * 2, count + 64)
  for (let requested = 1; requested <= searchTo; requested += 1) {
    const grid = chooseGrid(requested, imageWidth, imageHeight)
    const actual = grid.cols * grid.rows
    if (actual === count) return count
    if (actual >= count && (next === null || actual < next)) {
      next = actual
    }
  }
  return next
}

function squarestRows(
  cols: number,
  imageWidth: number,
  imageHeight: number,
): number {
  return squarerAxis((cols * imageHeight) / imageWidth, (rows) =>
    pieceStretch(cols, rows, imageWidth, imageHeight),
  )
}

function squarestCols(
  rows: number,
  imageWidth: number,
  imageHeight: number,
): number {
  return squarerAxis((rows * imageWidth) / imageHeight, (cols) =>
    pieceStretch(cols, rows, imageWidth, imageHeight),
  )
}

/** The integer nearest `ideal` whose pieces are closer to square. */
function squarerAxis(
  ideal: number,
  stretchAt: (value: number) => number,
): number {
  if (!Number.isFinite(ideal) || ideal <= 1) return 1
  const lo = Math.max(1, Math.floor(ideal))
  const hi = Math.ceil(ideal)
  if (hi === lo) return lo
  const stretchLo = stretchAt(lo)
  const stretchHi = stretchAt(hi)
  if (stretchLo < stretchHi - 1e-9) return lo
  if (stretchHi < stretchLo - 1e-9) return hi
  return Math.abs(lo - ideal) <= Math.abs(hi - ideal) ? lo : hi
}

function pieceStretch(
  cols: number,
  rows: number,
  imageWidth: number,
  imageHeight: number,
): number {
  const ratio = imageWidth / cols / (imageHeight / rows)
  return ratio >= 1 ? ratio : 1 / ratio
}

// Lower is better: squareness, then distance from the requested count,
// then distance from the real-valued grid, then the picture's orientation.
function gridKey(
  cols: number,
  rows: number,
  imageWidth: number,
  imageHeight: number,
  count: number,
  idealCols: number,
  idealRows: number,
): number[] {
  const stretch = pieceStretch(cols, rows, imageWidth, imageHeight)
  const countGap = Math.abs(cols * rows - count)
  const drift = Math.abs(cols - idealCols) + Math.abs(rows - idealRows)
  const across = imageWidth >= imageHeight
  const turned = across ? cols < rows : rows < cols
  return [stretch, countGap, drift, turned ? 1 : 0, rows, cols]
}

function betterGrid(next: readonly number[], best: readonly number[]): boolean {
  const limit = Math.max(next.length, best.length)
  for (let index = 0; index < limit; index += 1) {
    const candidate = next[index] ?? 0
    const current = best[index] ?? 0
    if (candidate < current - 1e-9) return true
    if (current < candidate - 1e-9) return false
  }
  return false
}
