import type { Interval } from './types'

/** Sorts, drops empty intervals and merges overlapping or touching ones. */
export function normalize(intervals: readonly Interval[]): Interval[] {
  const sorted = intervals
    .filter((i) => i.end > i.start)
    .map((i) => ({ start: i.start, end: i.end }))
    .sort((a, b) => a.start - b.start)
  const result: Interval[] = []
  for (const current of sorted) {
    const last = result[result.length - 1]
    if (last && current.start <= last.end) {
      last.end = Math.max(last.end, current.end)
    } else {
      result.push(current)
    }
  }
  return result
}

export function union(...sets: readonly (readonly Interval[])[]): Interval[] {
  return normalize(sets.flat())
}

export function intersect(a: readonly Interval[], b: readonly Interval[]): Interval[] {
  const left = normalize(a)
  const right = normalize(b)
  const result: Interval[] = []
  let i = 0
  let j = 0
  while (i < left.length && j < right.length) {
    const l = left[i]!
    const r = right[j]!
    const start = Math.max(l.start, r.start)
    const end = Math.min(l.end, r.end)
    if (end > start) result.push({ start, end })
    if (l.end < r.end) i++
    else j++
  }
  return result
}

/** `a` without everything covered by `b`. */
export function subtract(a: readonly Interval[], b: readonly Interval[]): Interval[] {
  const cuts = normalize(b)
  const result: Interval[] = []
  for (const base of normalize(a)) {
    let cursor = base.start
    for (const cut of cuts) {
      if (cut.end <= cursor) continue
      if (cut.start >= base.end) break
      if (cut.start > cursor) result.push({ start: cursor, end: cut.start })
      cursor = Math.max(cursor, cut.end)
      if (cursor >= base.end) break
    }
    if (cursor < base.end) result.push({ start: cursor, end: base.end })
  }
  return result
}

/** Clips every interval to `window`. */
export function clip(intervals: readonly Interval[], window: Interval): Interval[] {
  return intersect(intervals, [window])
}

/** Whether `[start, end)` lies completely inside one interval of the normalized set. */
export function covers(normalized: readonly Interval[], start: number, end: number): boolean {
  return normalized.some((i) => i.start <= start && end <= i.end)
}

/** Widens every interval by `ms` on both sides. */
export function expand(intervals: readonly Interval[], ms: number): Interval[] {
  return intervals.map((i) => ({ start: i.start - ms, end: i.end + ms }))
}
