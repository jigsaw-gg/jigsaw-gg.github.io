/** Dev overlay: rolling count of world-stream ticks (rx vs applied). */

const KEEP_MS = 6000

type Series = 'rx' | 'ok' | 'drop'

const series: Record<Series, number[]> = {
  rx: [],
  ok: [],
  drop: [],
}

const listeners = new Set<() => void>()

function prune(bucket: number[], now: number): void {
  const cutoff = now - KEEP_MS
  while (bucket.length > 0 && bucket[0]! < cutoff) {
    bucket.shift()
  }
}

function push(kind: Series, now: number = performance.now()): void {
  prune(series.rx, now)
  prune(series.ok, now)
  prune(series.drop, now)
  series[kind].push(now)
  for (const listener of listeners) listener()
}

export function recordServerTickReceived(now?: number): void {
  push('rx', now ?? performance.now())
}

export function recordServerTickApplied(now?: number): void {
  push('ok', now ?? performance.now())
}

export function recordServerTickDropped(now?: number): void {
  push('drop', now ?? performance.now())
}

export function clearServerTickIngressStats(): void {
  series.rx.length = 0
  series.ok.length = 0
  series.drop.length = 0
  for (const listener of listeners) listener()
}

function countWindow(
  bucket: number[],
  now: number,
): { s1: number; s2: number; s5: number } {
  prune(bucket, now)
  let s1 = 0
  let s2 = 0
  let s5 = 0
  for (let i = bucket.length - 1; i >= 0; i--) {
    const age = now - bucket[i]!
    if (age > 5000) break
    s5 += 1
    if (age <= 2000) s2 += 1
    if (age <= 1000) s1 += 1
  }
  return { s1, s2, s5 }
}

export type TickWindowCounts = { s1: number; s2: number; s5: number }

export function serverTickCounts(now: number = performance.now()): {
  rx: TickWindowCounts
  ok: TickWindowCounts
  drop: TickWindowCounts
} {
  return {
    rx: countWindow(series.rx, now),
    ok: countWindow(series.ok, now),
    drop: countWindow(series.drop, now),
  }
}

export function formatTickWindows(c: TickWindowCounts): string {
  return `${c.s1}/${c.s2}/${c.s5}`
}

export function subscribeServerTickIngressStats(
  listener: () => void,
): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
