import type { Slot } from './api'

const dayFormat = new Intl.DateTimeFormat('de-CH', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
})

/**
 * `Mittwoch, 9. Dezember` for a local date `YYYY-MM-DD`. The API already delivers wall-clock
 * time of the location, so no time zone conversion happens in the browser.
 */
export function formatDay(localDate: string): string {
  const [year, month, day] = localDate.split('-').map(Number) as [number, number, number]
  return dayFormat.format(Date.UTC(year, month - 1, day, 12))
}

/** `10:00` from `YYYY-MM-DDTHH:MM`. */
export function formatTime(localStart: string): string {
  return localStart.slice(11, 16)
}

/** `Mittwoch, 9. Dezember, 10:00 Uhr` */
export function formatSlot(localStart: string): string {
  return `${formatDay(localStart.slice(0, 10))}, ${formatTime(localStart)} Uhr`
}

/** `CHF 140.–` resp. `CHF 180.50` from an amount in Rappen. */
export function formatPrice(rappen: number, currency: string): string {
  const francs = Math.trunc(rappen / 100)
  const rest = rappen % 100
  return `${currency} ${francs}.${rest === 0 ? '–' : String(rest).padStart(2, '0')}`
}

/** `Dienstag, 8. Dezember, 08:00 Uhr` in the given time zone, for the answer deadline. */
export function formatDeadline(iso: string, timezone: string): string {
  const format = new Intl.DateTimeFormat('de-CH', {
    timeZone: timezone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
  const parts = Object.fromEntries(
    format.formatToParts(new Date(iso)).map((p) => [p.type, p.value]),
  )
  return `${parts.weekday}, ${parts.day}. ${parts.month}, ${parts.hour}:${parts.minute} Uhr`
}

export interface SlotDay {
  /** `YYYY-MM-DD` */
  date: string
  label: string
  slots: Slot[]
}

/** Slots grouped by local day, in the order the API delivers them (next free first, K3). */
export function groupByDay(slots: readonly Slot[]): SlotDay[] {
  const days: SlotDay[] = []
  for (const slot of slots) {
    const date = slot.localStart.slice(0, 10)
    let day = days[days.length - 1]
    if (!day || day.date !== date) {
      day = { date, label: formatDay(date), slots: [] }
      days.push(day)
    }
    day.slots.push(slot)
  }
  return days
}
