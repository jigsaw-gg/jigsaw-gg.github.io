/** For every cell, the coordinates of the nearest `true` cell. */

export function nearestFeature(
  feature: ArrayLike<boolean>,
  width: number,
  height: number,
): Array<{ x: number; y: number } | null> {
  const out: Array<{ x: number; y: number } | null> = new Array(
    width * height,
  ).fill(null)
  if (width === 0 || height === 0 || feature.length < width * height) {
    return out
  }

  const vertical: Array<number | null> = new Array(width * height).fill(null)
  for (let x = 0; x < width; x += 1) {
    let prev: number | null = null
    for (let y = 0; y < height; y += 1) {
      if (feature[y * width + x]) prev = y
      vertical[y * width + x] = prev
    }
    let next: number | null = null
    for (let y = height - 1; y >= 0; y -= 1) {
      if (feature[y * width + x]) next = y
      const index = y * width + x
      vertical[index] = nearer(y, vertical[index] ?? null, next)
    }
  }

  const inf = Number.MAX_SAFE_INTEGER / 4
  const columnCost = new Array<number>(width).fill(inf)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sourceY = vertical[y * width + x]
      if (sourceY == null) {
        columnCost[x] = inf
      } else {
        const dy = y - sourceY
        columnCost[x] = dy * dy
      }
    }
    const sourceX = lowerEnvelope(columnCost)
    for (let x = 0; x < width; x += 1) {
      const qx = sourceX[x]
      if (qx == null) continue
      const sourceY = vertical[y * width + qx]
      if (sourceY == null) continue
      out[y * width + x] = { x: qx, y: sourceY }
    }
  }
  return out
}

function nearer(
  y: number,
  left: number | null,
  right: number | null,
): number | null {
  if (left != null && right != null) {
    return Math.abs(y - left) <= Math.abs(y - right) ? left : right
  }
  return left ?? right
}

function lowerEnvelope(cost: readonly number[]): Array<number | null> {
  const n = cost.length
  const site = new Array<number>(n).fill(0)
  const bound = new Array<number>(n + 1).fill(0)
  let count = 0
  site[0] = 0
  bound[0] = Number.MIN_SAFE_INTEGER / 4
  bound[1] = Number.MAX_SAFE_INTEGER / 4
  for (let q = 1; q < n; q += 1) {
    let crossing = parabolaCross(
      site[count] ?? 0,
      cost[site[count] ?? 0] ?? 0,
      q,
      cost[q] ?? 0,
    )
    while (crossing <= (bound[count] ?? 0)) {
      if (count === 0) break
      count -= 1
      crossing = parabolaCross(
        site[count] ?? 0,
        cost[site[count] ?? 0] ?? 0,
        q,
        cost[q] ?? 0,
      )
    }
    count += 1
    site[count] = q
    bound[count] = crossing
    bound[count + 1] = Number.MAX_SAFE_INTEGER / 4
  }

  const owner: Array<number | null> = new Array(n).fill(null)
  let envelope = 0
  const empty = Number.MAX_SAFE_INTEGER / 8
  for (let q = 0; q < n; q += 1) {
    while ((bound[envelope + 1] ?? 0) < q) envelope += 1
    const chosen = site[envelope] ?? 0
    if ((cost[chosen] ?? empty) < empty) owner[q] = chosen
  }
  return owner
}

function parabolaCross(
  left: number,
  leftCost: number,
  right: number,
  rightCost: number,
): number {
  const numer = rightCost - leftCost + right * right - left * left
  const denom = 2 * (right - left)
  return Math.floor(numer / denom)
}
