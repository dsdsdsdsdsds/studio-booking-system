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

const utc = (instant: EpochMs) => ICAL.Time.fromJSDate(new Date(instant), true)

function toEvent(entry: CalendarEntry): ICAL.Component {
  const event = new ICAL.Component('vevent')
  event.addPropertyWithValue('uid', entry.uid)
  event.addPropertyWithValue('dtstamp', utc(entry.createdAt))
  event.addPropertyWithValue('dtstart', utc(entry.start))
  event.addPropertyWithValue('dtend', utc(entry.end))
  event.addPropertyWithValue('summary', entry.summary)
  if (entry.location) event.addPropertyWithValue('location', entry.location)
  event.addPropertyWithValue('description', entry.description)
  return event
}

function toCalendar(events: ICAL.Component[]): ICAL.Component {
  const calendar = new ICAL.Component('vcalendar')
  calendar.addPropertyWithValue('version', '2.0')
  calendar.addPropertyWithValue('prodid', '-//studio-booking-system//DE')
  calendar.addPropertyWithValue('method', 'PUBLISH')
  for (const event of events) calendar.addSubcomponent(event)
  return calendar
}

/** Calendar entry (.ics) for the confirmation; times in UTC, so no time zone data is needed. */
export function buildCalendarEntry(entry: CalendarEntry): string {
  return `${toCalendar([toEvent(entry)]).toString()}\r\n`
}

/** Several calendar entries in one file, e.g. all appointments of a series. */
export function buildCalendarEntries(entries: CalendarEntry[]): string {
  return `${toCalendar(entries.map(toEvent)).toString()}\r\n`
}

/** A whole calendar to subscribe to: one entry per appointment, under a name of its own. */
export function buildCalendarFeed(name: string, entries: CalendarEntry[]): string {
  const calendar = toCalendar(entries.map(toEvent))
  calendar.addPropertyWithValue('x-wr-calname', name)
  return `${calendar.toString()}\r\n`
}
