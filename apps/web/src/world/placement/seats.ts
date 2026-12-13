interface Slot {
  x: number
  y: number
}

/**
 * Columns and rows of the one-piece frame around the centered reserve.
 * Corners belong to the top and bottom rows. The pitch stays at least the
 * scatter gap, and any leftover span is shared so the corners keep that gap
 * from the reserve.
 */
function innerFrame(
  reserveW: number,
  reserveH: number,
  cellW: number,
  cellH: number,
  gapX: number,
  gapY: number,
): { xs: number[]; ys: number[] } {
  const slotW = cellW + gapX
  const slotH = cellH + gapY
  const insetX = reserveW / 2 + gapX
  const insetY = reserveH / 2 + gapY
  const leftX = -insetX - cellW
  const rightX = insetX
  const topY = -insetY - cellH
  const bottomY = insetY
  const spanW = rightX + cellW - leftX
  const countX = Math.max(2, Math.floor((spanW + gapX) / slotW))
  const extraX = Math.max(0, spanW - (countX * cellW + (countX - 1) * gapX))
  const pitchX = cellW + gapX + extraX / (countX - 1)
  const xs: number[] = []
  for (let index = 0; index < countX; index += 1) {
    xs.push(leftX + index * pitchX)
  }

  const sideTop = topY + cellH + gapY
  const sideSpan = bottomY - gapY - sideTop
  const countY = Math.floor((sideSpan + gapY) / slotH)
  const ys = [topY]
  if (countY > 0) {
    const extraY = Math.max(
      0,
      sideSpan - (countY * cellH + (countY - 1) * gapY),
    )
    const pitchY = countY === 1 ? 0 : cellH + gapY + extraY / (countY - 1)
    const offsetY = countY === 1 ? extraY / 2 : 0
    for (let index = 0; index < countY; index += 1) {
      ys.push(sideTop + offsetY + index * pitchY)
    }
  }
  ys.push(bottomY)
  return { xs, ys }
}

/** Center, then the cell left of it, then the cell right of it, and outward. */
function centerOut(values: number[]): number[] {
  const mid = (values.length - 1) / 2
  return values
    .map((value, index) => ({ value, index, dist: Math.abs(index - mid) }))
    .sort((a, b) => a.dist - b.dist || a.index - b.index)
    .map((entry) => entry.value)
}

function place(slots: Slot[], count: number, x: number, y: number): boolean {
  if (slots.length >= count) return false
  slots.push({ x, y })
  return true
}

/**
 * Seats for pieces taken in shuffle order.
 * The first seats trace the one-piece frame around the reserve. After that
 * frame is full, pieces grow it: the new left and right columns from top to
 * bottom, then the row above from the center outward, then the row below.
 */
export function slotsAroundReserve(
  count: number,
  reserveW: number,
  reserveH: number,
  cellW: number,
  cellH: number,
  gapX: number,
  gapY: number,
): Slot[] {
  if (count <= 0) return []
  const frame = innerFrame(reserveW, reserveH, cellW, cellH, gapX, gapY)
  const topY = frame.ys[0]
  const bottomY = frame.ys[frame.ys.length - 1]
  const leftX = frame.xs[0]
  const rightX = frame.xs[frame.xs.length - 1]
  if (
    topY === undefined ||
    bottomY === undefined ||
    leftX === undefined ||
    rightX === undefined
  ) {
    return []
  }
  const slots: Slot[] = []
  for (const x of frame.xs) {
    if (!place(slots, count, x, topY)) return slots
  }
  for (let index = 1; index < frame.ys.length - 1; index += 1) {
    const y = frame.ys[index]
    if (y === undefined || !place(slots, count, rightX, y)) return slots
  }
  for (let index = frame.xs.length - 1; index >= 0; index -= 1) {
    const x = frame.xs[index]
    if (x === undefined || !place(slots, count, x, bottomY)) return slots
  }
  for (let index = frame.ys.length - 2; index >= 1; index -= 1) {
    const y = frame.ys[index]
    if (y === undefined || !place(slots, count, leftX, y)) return slots
  }

  let xs = frame.xs
  let ys = frame.ys
  for (let guard = 0; slots.length < count; guard += 1) {
    if (guard > count) {
      throw new Error('could not place every piece around the center')
    }
    const outerLeft = (xs[0] ?? 0) - (cellW + gapX)
    const outerRight = (xs[xs.length - 1] ?? 0) + (cellW + gapX)
    for (const y of ys) {
      if (!place(slots, count, outerLeft, y)) return slots
      if (!place(slots, count, outerRight, y)) return slots
    }
    xs = [outerLeft, ...xs, outerRight]
    const aboveY = (ys[0] ?? 0) - (cellH + gapY)
    for (const x of centerOut(xs)) {
      if (!place(slots, count, x, aboveY)) return slots
    }
    ys = [aboveY, ...ys]
    const belowY = (ys[ys.length - 1] ?? 0) + (cellH + gapY)
    for (const x of centerOut(xs)) {
      if (!place(slots, count, x, belowY)) return slots
    }
    ys = [...ys, belowY]
  }
  return slots
}
