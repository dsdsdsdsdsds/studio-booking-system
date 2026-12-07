import { toZonedParts } from '@studio-booking/core'
import type { EpochMs } from '@studio-booking/core'

const dateFormats = new Map<string, Intl.DateTimeFormat>()

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** `Mittwoch, 9. Dezember 2026` in the given time zone. */
export function formatDate(instant: EpochMs, timezone: string): string {
  let format = dateFormats.get(timezone)
  if (!format) {
    format = new Intl.DateTimeFormat('de-CH', {
      timeZone: timezone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
    dateFormats.set(timezone, format)
  }
  return format.format(instant)
}

/** `10:00` (wall clock in the given time zone). */
export function formatTime(instant: EpochMs, timezone: string): string {
  const p = toZonedParts(instant, timezone)
  return `${pad(p.hour)}:${pad(p.minute)}`
}

/** `Mittwoch, 9. Dezember 2026, 10:00–11:00 Uhr` */
export function formatAppointment(start: EpochMs, end: EpochMs, timezone: string): string {
  return `${formatDate(start, timezone)}, ${formatTime(start, timezone)}–${formatTime(end, timezone)} Uhr`
}

/** `Dienstag, 8. Dezember 2026, 08:00 Uhr` */
export function formatDeadline(instant: EpochMs, timezone: string): string {
  return `${formatDate(instant, timezone)}, ${formatTime(instant, timezone)} Uhr`
}

/** `CHF 140.00` from an amount in Rappen. */
export function formatMoney(rappen: number, currency: string): string {
  return `${currency} ${Math.trunc(rappen / 100)}.${pad(Math.abs(rappen) % 100)}`
}
