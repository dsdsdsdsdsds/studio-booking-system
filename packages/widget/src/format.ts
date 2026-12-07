import type { Slot } from './api'
import type { Messages } from './messages'

const dayFormats = new Map<string, Intl.DateTimeFormat>()

/** en-GB puts no comma after the weekday; one reads better in a list of dates. */
function withComma(text: string): string {
  return text.replace(/^(\p{L}+) (?=\d)/u, '$1, ')
}

/**
 * `Wednesday, 9 December` / `Mittwoch, 9. Dezember` for a local date `YYYY-MM-DD`. The API already
 * delivers wall-clock time of the location, so no time zone conversion happens in the browser.
 */
export function formatDay(localDate: string, m: Messages): string {
  let format = dayFormats.get(m.intlLocale)
  if (!format) {
    format = new Intl.DateTimeFormat(m.intlLocale, {
      timeZone: 'UTC',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    })
    dayFormats.set(m.intlLocale, format)
  }
  const [year, month, day] = localDate.split('-').map(Number) as [number, number, number]
  return withComma(format.format(Date.UTC(year, month - 1, day, 12)))
}

/** `10:00` from `YYYY-MM-DDTHH:MM`. */
export function formatTime(localStart: string): string {
  return localStart.slice(11, 16)
}

/** `Wednesday, 9 December, 10:00` / `Mittwoch, 9. Dezember, 10:00 Uhr` */
export function formatSlot(localStart: string, m: Messages): string {
  return `${formatDay(localStart.slice(0, 10), m)}, ${formatTime(localStart)}${m.clockSuffix}`
}

/** `CHF 140` resp. `CHF 180.50` from an amount in Rappen. */
export function formatPrice(rappen: number, currency: string): string {
  const francs = Math.trunc(rappen / 100)
  const rest = rappen % 100
  return rest === 0
    ? `${currency} ${francs}`
    : `${currency} ${francs}.${String(rest).padStart(2, '0')}`
}

/** `Tuesday, 8 December, 08:00` in the given time zone, for the answer deadline. */
export function formatDeadline(iso: string, timezone: string, m: Messages): string {
  const instant = new Date(iso)
  const day = new Intl.DateTimeFormat(m.intlLocale, {
    timeZone: timezone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(instant)
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant)
  return `${withComma(day)}, ${time}${m.clockSuffix}`
}

export interface SlotDay {
  /** `YYYY-MM-DD` */
  date: string
  slots: Slot[]
}

/** Slots grouped by local day, in the order the API delivers them (next free first, K3). */
export function groupByDay(slots: readonly Slot[]): SlotDay[] {
  const days: SlotDay[] = []
  for (const slot of slots) {
    const date = slot.localStart.slice(0, 10)
    let day = days[days.length - 1]
    if (!day || day.date !== date) {
      day = { date, slots: [] }
      days.push(day)
    }
    day.slots.push(slot)
  }
  return days
}
