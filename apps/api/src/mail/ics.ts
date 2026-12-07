import type { EpochMs } from '@studio-booking/core'
import ICAL from 'ical.js'

export interface CalendarEntry {
  uid: string
  start: EpochMs
  end: EpochMs
  summary: string
  location: string | null
  description: string
  createdAt: EpochMs
}

/** Calendar entry (.ics) for the confirmation; times in UTC, so no time zone data is needed. */
export function buildCalendarEntry(entry: CalendarEntry): string {
  const utc = (instant: EpochMs) => ICAL.Time.fromJSDate(new Date(instant), true)
  const event = new ICAL.Component('vevent')
  event.addPropertyWithValue('uid', entry.uid)
  event.addPropertyWithValue('dtstamp', utc(entry.createdAt))
  event.addPropertyWithValue('dtstart', utc(entry.start))
  event.addPropertyWithValue('dtend', utc(entry.end))
  event.addPropertyWithValue('summary', entry.summary)
  if (entry.location) event.addPropertyWithValue('location', entry.location)
  event.addPropertyWithValue('description', entry.description)

  const calendar = new ICAL.Component('vcalendar')
  calendar.addPropertyWithValue('version', '2.0')
  calendar.addPropertyWithValue('prodid', '-//studio-booking-system//DE')
  calendar.addPropertyWithValue('method', 'PUBLISH')
  calendar.addSubcomponent(event)
  return `${calendar.toString()}\r\n`
}
