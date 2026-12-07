import { toZonedParts } from '@studio-booking/core'
import type { EpochMs } from '@studio-booking/core'
import type { Locale } from '../i18n/locale'

/** Regional formats per language: day before month and the 24-hour clock in both. */
const INTL_LOCALE: Record<Locale, string> = { en: 'en-GB', de: 'de-CH' }
/** Word after a time of day, where the language has one (`10:00 Uhr`). */
const CLOCK_SUFFIX: Record<Locale, string> = { en: '', de: ' Uhr' }

const dateFormats = new Map<string, Intl.DateTimeFormat>()

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** `Wednesday, 9 December 2026` / `Mittwoch, 9. Dezember 2026` in the given time zone. */
export function formatDate(instant: EpochMs, timezone: string, locale: Locale): string {
  const key = `${locale}|${timezone}`
  let format = dateFormats.get(key)
  if (!format) {
    format = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
      timeZone: timezone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
    dateFormats.set(key, format)
  }
  // en-GB puts no comma after the weekday; one reads better in a sentence.
  return format.format(instant).replace(/^(\p{L}+) (?=\d)/u, '$1, ')
}

/** `10:00` (wall clock in the given time zone). */
export function formatTime(instant: EpochMs, timezone: string): string {
  const p = toZonedParts(instant, timezone)
  return `${pad(p.hour)}:${pad(p.minute)}`
}

/** `Wednesday, 9 December 2026, 10:00–11:00` / `Mittwoch, 9. Dezember 2026, 10:00–11:00 Uhr` */
export function formatAppointment(
  start: EpochMs,
  end: EpochMs,
  timezone: string,
  locale: Locale,
): string {
  const times = `${formatTime(start, timezone)}–${formatTime(end, timezone)}`
  return `${formatDate(start, timezone, locale)}, ${times}${CLOCK_SUFFIX[locale]}`
}

/** `Tuesday, 8 December 2026, 08:00` / `Dienstag, 8. Dezember 2026, 08:00 Uhr` */
export function formatDeadline(instant: EpochMs, timezone: string, locale: Locale): string {
  const time = formatTime(instant, timezone)
  return `${formatDate(instant, timezone, locale)}, ${time}${CLOCK_SUFFIX[locale]}`
}

/** `CHF 140.00` from an amount in Rappen. */
export function formatMoney(rappen: number, currency: string): string {
  return `${currency} ${Math.trunc(rappen / 100)}.${pad(Math.abs(rappen) % 100)}`
}
