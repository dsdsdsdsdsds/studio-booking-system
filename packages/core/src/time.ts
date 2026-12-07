import type { EpochMs, Interval, IsoWeekday, OpeningHours } from './types'

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

export interface ZonedParts {
  year: number
  /** 1–12 */
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatter(timezone: string): Intl.DateTimeFormat {
  let f = formatters.get(timezone)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    formatters.set(timezone, f)
  }
  return f
}

/** Whether `timezone` is an IANA time zone name known to the runtime (e.g. `Europe/Zurich`). */
export function isValidTimeZone(timezone: string): boolean {
  if (formatters.has(timezone)) return true
  try {
    formatter(timezone)
    return true
  } catch {
    return false
  }
}

/** Wall-clock fields of an instant in the given time zone. */
export function toZonedParts(instant: EpochMs, timezone: string): ZonedParts {
  const parts: Record<string, number> = {}
  for (const part of formatter(timezone).formatToParts(instant)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value)
  }
  return {
    year: parts.year!,
    month: parts.month!,
    day: parts.day!,
    hour: parts.hour!,
    minute: parts.minute!,
    second: parts.second!,
  }
}

/** UTC offset of the time zone at the instant, in milliseconds (CET = +1 h). */
export function offsetMs(instant: EpochMs, timezone: string): number {
  const p = toZonedParts(instant, timezone)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return asUtc - Math.floor(instant / 1000) * 1000
}

/**
 * Instant for a wall-clock time in the time zone. Fields may overflow (hour 24 = next day).
 * A time skipped by the spring transition maps to the instant one hour later (02:30 → 03:30);
 * a time repeated by the autumn transition maps to its second occurrence (standard time).
 */
export function zonedToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string,
): EpochMs {
  const local = Date.UTC(year, month - 1, day, hour, minute)
  const firstGuess = local - offsetMs(local, timezone)
  return local - offsetMs(firstGuess, timezone)
}

/** Minutes since local midnight of the instant (wall clock). */
export function localMinuteOfDay(instant: EpochMs, timezone: string): number {
  const p = toZonedParts(instant, timezone)
  return p.hour * 60 + p.minute
}

function parseClock(value: string): { hour: number; minute: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value)
  const hour = match ? Number(match[1]) : NaN
  const minute = match ? Number(match[2]) : NaN
  if (!(hour >= 0 && hour <= 24 && minute >= 0 && minute < 60) || (hour === 24 && minute !== 0)) {
    throw new RangeError(`Invalid clock time: ${value}`)
  }
  return { hour, minute }
}

/**
 * Concrete opening intervals inside `window` for weekly opening hours given in the
 * wall-clock time of `timezone`. Days with a time change are simply shorter or longer.
 */
export function expandOpeningHours(
  hours: readonly OpeningHours[],
  window: Interval,
  timezone: string,
): Interval[] {
  if (window.end <= window.start || hours.length === 0) return []
  const first = toZonedParts(window.start, timezone)
  const result: Interval[] = []
  // Calendar days are iterated on a UTC "carrier" date; start one day early to be safe.
  for (let offset = -1; ; offset++) {
    const carrier = new Date(Date.UTC(first.year, first.month - 1, first.day + offset))
    const year = carrier.getUTCFullYear()
    const month = carrier.getUTCMonth() + 1
    const day = carrier.getUTCDate()
    if (zonedToUtc(year, month, day, 0, 0, timezone) >= window.end) break
    const weekday = (carrier.getUTCDay() === 0 ? 7 : carrier.getUTCDay()) as IsoWeekday
    for (const period of hours) {
      if (period.weekday !== weekday) continue
      const from = parseClock(period.from)
      const to = parseClock(period.to)
      const start = Math.max(
        zonedToUtc(year, month, day, from.hour, from.minute, timezone),
        window.start,
      )
      const end = Math.min(zonedToUtc(year, month, day, to.hour, to.minute, timezone), window.end)
      if (end > start) result.push({ start, end })
    }
  }
  return result
}
