import { isValidTimeZone, zonedToUtc } from '@studio-booking/core'
import type { EpochMs, FeedSnapshot, Interval } from '@studio-booking/core'
import ICAL from 'ical.js'
import { CalendarFetchError } from './errors'
import { selectIntervals } from './events'
import type { CalendarEvent } from './events'
import { DEFAULT_FETCH_TIMEOUT_MS, fetchText } from './http'
import type { FetchLike } from './http'
import type { CalendarProvider, CalendarSource } from './provider'

/** Guard against runaway series (e.g. `FREQ=SECONDLY`); such a feed counts as unreadable. */
const MAX_OCCURRENCES_PER_SERIES = 50_000

/** Wall-clock fields as written in the feed, without any time zone attached. */
interface WallClock {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

type Resolver = (wall: WallClock) => EpochMs

function parseError(message: string): CalendarFetchError {
  return new CalendarFetchError('parse', message)
}

function wallOf(time: ICAL.Time): WallClock {
  return {
    year: time.year,
    month: time.month,
    day: time.day,
    hour: time.isDate ? 0 : time.hour,
    minute: time.isDate ? 0 : time.minute,
    second: time.isDate ? 0 : time.second,
  }
}

/** Moves a wall-clock time by whole calendar days (the time of day stays the same). */
function shiftDays(wall: WallClock, days: number): WallClock {
  const carrier = new Date(Date.UTC(wall.year, wall.month - 1, wall.day + days))
  return {
    ...wall,
    year: carrier.getUTCFullYear(),
    month: carrier.getUTCMonth() + 1,
    day: carrier.getUTCDate(),
  }
}

function asUtc(wall: WallClock): EpochMs {
  return Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second)
}

function isTime(value: unknown): value is ICAL.Time {
  return value instanceof ICAL.Time
}

/**
 * Turns the times of one feed into instants.
 *
 * ical.js is used for parsing and for expanding recurrence rules on plain wall-clock fields;
 * the conversion to instants is done here with the runtime's time zone database (via the core),
 * so that it does not depend on the quality of the `VTIMEZONE` blocks in the feed. Only for
 * non-IANA `TZID`s (e.g. Outlook's «W. Europe Standard Time») the feed's own `VTIMEZONE` is used.
 */
class FeedTimes {
  private readonly feedZones = new Map<string, ICAL.Timezone>()

  constructor(
    calendar: ICAL.Component,
    private readonly defaultTimezone: string,
  ) {
    for (const component of calendar.getAllSubcomponents('vtimezone')) {
      const tzid = component.getFirstPropertyValue('tzid')
      if (typeof tzid === 'string') {
        this.feedZones.set(tzid, new ICAL.Timezone({ component, tzid }))
      }
    }
  }

  private zoned(timezone: string): Resolver {
    return (wall) =>
      zonedToUtc(wall.year, wall.month, wall.day, wall.hour, wall.minute, timezone) +
      wall.second * 1000
  }

  /** Resolver for the zone a property value is expressed in. */
  resolver(property: ICAL.Property, time: ICAL.Time): Resolver {
    // All-day values and floating times are read as wall-clock time of the default zone.
    if (time.isDate) return this.zoned(this.defaultTimezone)
    if (time.zone === ICAL.Timezone.utcTimezone) return asUtc
    const tzid = property.getParameter('tzid')
    if (typeof tzid !== 'string' || tzid === '') return this.zoned(this.defaultTimezone)
    if (isValidTimeZone(tzid)) return this.zoned(tzid)
    const feedZone = this.feedZones.get(tzid)
    if (!feedZone) throw parseError('feed uses a time zone that is neither IANA nor defined')
    return (wall) => {
      const local = ICAL.Time.fromData({ ...wall, isDate: false })
      return asUtc(wall) - feedZone.utcOffset(local) * 1000
    }
  }

  instants(property: ICAL.Property): EpochMs[] {
    return property.getValues().map((value: unknown) => {
      // RDATE may carry periods; only their start matters here.
      const time = value instanceof ICAL.Period ? value.start : value
      if (!isTime(time)) throw parseError('unexpected date value')
      return this.resolver(property, time)(wallOf(time))
    })
  }
}

interface EventShape {
  start: ICAL.Time
  wall: WallClock
  resolve: Resolver
  allDay: boolean
  /** End of an occurrence starting at the given wall-clock time. */
  endOf: (wall: WallClock, start: EpochMs) => EpochMs
  transparent: boolean
  status: CalendarEvent['status']
}

function readShape(event: ICAL.Component, times: FeedTimes): EventShape {
  const startProperty = event.getFirstProperty('dtstart')
  const start = startProperty?.getFirstValue()
  if (!startProperty || !isTime(start)) throw parseError('event without DTSTART')
  const resolve = times.resolver(startProperty, start)
  const wall = wallOf(start)
  const allDay = start.isDate
  const startInstant = resolve(wall)

  let endOf: EventShape['endOf']
  const endProperty = event.getFirstProperty('dtend')
  const end = endProperty?.getFirstValue()
  const duration = event.getFirstPropertyValue('duration')
  if (endProperty && isTime(end)) {
    if (allDay && end.isDate) {
      // All-day events keep their length in calendar days (DTEND is exclusive).
      const days = Math.round((asUtc(wallOf(end)) - asUtc(wall)) / 86_400_000)
      endOf = (occurrence) => resolve(shiftDays(occurrence, days))
    } else {
      // RFC 5545: with DTEND, every occurrence has the same exact duration.
      const exact = times.resolver(endProperty, end)(wallOf(end)) - startInstant
      endOf = (_occurrence, occurrenceStart) => occurrenceStart + exact
    }
  } else if (duration instanceof ICAL.Duration) {
    // Nominal duration: days are calendar days, the rest is exact time.
    const days = duration.isNegative ? 0 : duration.weeks * 7 + duration.days
    const rest = duration.isNegative
      ? 0
      : (duration.hours * 3600 + duration.minutes * 60 + duration.seconds) * 1000
    endOf = (occurrence) => resolve(shiftDays(occurrence, days)) + rest
  } else if (allDay) {
    endOf = (occurrence) => resolve(shiftDays(occurrence, 1))
  } else {
    endOf = (_occurrence, occurrenceStart) => occurrenceStart
  }

  const status = String(event.getFirstPropertyValue('status') ?? '').toUpperCase()
  const transp = String(event.getFirstPropertyValue('transp') ?? '').toUpperCase()
  return {
    start,
    wall,
    resolve,
    allDay,
    endOf,
    transparent: transp === 'TRANSPARENT',
    status:
      status === 'CANCELLED' ? 'cancelled' : status === 'TENTATIVE' ? 'tentative' : 'confirmed',
  }
}

function untilInstant(until: ICAL.Time, shape: EventShape): EpochMs {
  if (until.zone === ICAL.Timezone.utcTimezone && !until.isDate) return asUtc(wallOf(until))
  // A date-only UNTIL includes that whole day.
  const wall = wallOf(until)
  return shape.resolve(until.isDate ? { ...wall, hour: 23, minute: 59, second: 59 } : wall)
}

/** Start and end instants of all occurrences of a (possibly recurring) event that touch `range`. */
function occurrences(
  event: ICAL.Component,
  shape: EventShape,
  times: FeedTimes,
  range: Interval,
): Map<EpochMs, EpochMs> {
  const result = new Map<EpochMs, EpochMs>()
  const add = (wall: WallClock, start: EpochMs) => {
    const end = shape.endOf(wall, start)
    if (end > range.start && start < range.end) result.set(start, end)
  }
  const firstStart = shape.resolve(shape.wall)
  add(shape.wall, firstStart)

  for (const property of event.getAllProperties('rrule')) {
    const rule = property.getFirstValue()
    if (!(rule instanceof ICAL.Recur)) throw parseError('invalid RRULE')
    const until = rule.until ? untilInstant(rule.until, shape) : null
    // The rule is expanded on floating wall-clock time; UNTIL is checked on instants instead.
    const unbounded = ICAL.Recur.fromData({ ...rule.toJSON() })
    unbounded.until = null
    const iterator = unbounded.iterator(ICAL.Time.fromData({ ...shape.wall, isDate: shape.allDay }))
    let count = 0
    for (let next = iterator.next(); next; next = iterator.next()) {
      if (++count > MAX_OCCURRENCES_PER_SERIES) throw parseError('series with too many occurrences')
      const wall = wallOf(next)
      const start = shape.resolve(wall)
      if (start >= range.end || (until !== null && start > until)) break
      add(wall, start)
    }
  }

  const exactDuration = shape.endOf(shape.wall, firstStart) - firstStart
  for (const property of event.getAllProperties('rdate')) {
    for (const start of times.instants(property)) {
      const end = start + exactDuration
      if (end > range.start && start < range.end) result.set(start, end)
    }
  }
  for (const property of event.getAllProperties('exdate')) {
    for (const excluded of times.instants(property)) result.delete(excluded)
  }
  return result
}

/**
 * Parses an iCalendar feed and returns all concrete events touching `range`
 * (series expanded, single occurrences replaced by their `RECURRENCE-ID` overrides).
 * Cancelled and «free» events are returned with their flags; `selectIntervals` decides.
 *
 * Floating times and all-day dates are read as wall-clock time of `timezone`.
 * Throws `CalendarFetchError('parse')` for anything that is not a readable calendar.
 */
export function expandIcalFeed(text: string, timezone: string, range: Interval): CalendarEvent[] {
  try {
    const calendar = new ICAL.Component(ICAL.parse(text))
    if (calendar.name !== 'vcalendar') throw parseError('feed is not a VCALENDAR')
    const times = new FeedTimes(calendar, timezone)

    const masters: ICAL.Component[] = []
    const overrides: ICAL.Component[] = []
    /** Per UID: start instants of the occurrences replaced by an override. */
    const replaced = new Map<string, Set<EpochMs>>()
    for (const event of calendar.getAllSubcomponents('vevent')) {
      const recurrenceId = event.getFirstProperty('recurrence-id')
      if (!recurrenceId) {
        masters.push(event)
        continue
      }
      if (recurrenceId.getParameter('range')) {
        // «This and future» overrides are rare; rather no data than wrong data.
        throw parseError('RECURRENCE-ID with RANGE is not supported')
      }
      const uid = String(event.getFirstPropertyValue('uid') ?? '')
      const instants = replaced.get(uid) ?? new Set<EpochMs>()
      for (const instant of times.instants(recurrenceId)) instants.add(instant)
      replaced.set(uid, instants)
      overrides.push(event)
    }

    const events: CalendarEvent[] = []
    const push = (shape: EventShape, start: EpochMs, end: EpochMs) => {
      const { allDay, transparent, status } = shape
      // Whose calendar a feed is cannot be told from the feed, so «declined» is never known.
      events.push({ start, end, allDay, transparent, declined: false, status })
    }
    for (const event of masters) {
      const shape = readShape(event, times)
      const skipped = replaced.get(String(event.getFirstPropertyValue('uid') ?? ''))
      for (const [start, end] of occurrences(event, shape, times, range)) {
        if (!skipped?.has(start)) push(shape, start, end)
      }
    }
    for (const event of overrides) {
      const shape = readShape(event, times)
      const start = shape.resolve(shape.wall)
      const end = shape.endOf(shape.wall, start)
      if (end > range.start && start < range.end) push(shape, start, end)
    }
    return events.sort((a, b) => a.start - b.start || a.end - b.end)
  } catch (error) {
    if (error instanceof CalendarFetchError) throw error
    // Library messages may quote lines of the feed, so they are not passed on.
    throw parseError('feed is not valid iCalendar')
  }
}

function feedUrl(externalRef: string): string {
  let url: URL
  try {
    url = new URL(externalRef.trim().replace(/^webcals?:\/\//i, 'https://'))
  } catch {
    throw new CalendarFetchError('invalid_source', 'feed URL is not a valid URL')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new CalendarFetchError('invalid_source', 'feed URL must use http(s) or webcal')
  }
  return url.toString()
}

export interface IcalCalendarProviderOptions {
  fetch: FetchLike
  now: () => EpochMs
  /** Zone for floating times and all-day dates. */
  timezone: string
  timeoutMs?: number
}

/**
 * Reads iCal feeds (`type = ical`, `externalRef` = feed URL). Read-only by nature.
 * Throws `CalendarFetchError` if the feed cannot be loaded or parsed; caching and the
 * fallback to the last good state are the job of `CachingCalendarProvider`.
 */
export class IcalCalendarProvider implements CalendarProvider {
  constructor(private readonly options: IcalCalendarProviderOptions) {}

  async getFeed(source: CalendarSource, range: Interval): Promise<FeedSnapshot> {
    const url = feedUrl(source.externalRef)
    // Taken before the request: the data is at least as old as this.
    const fetchedAt = this.options.now()
    const response = await fetchText(
      this.options.fetch,
      url,
      { headers: { accept: 'text/calendar' } },
      this.options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS,
    )
    if (!response.ok) {
      throw new CalendarFetchError('http', `HTTP ${response.status}`, response.status)
    }
    const events = expandIcalFeed(response.body, this.options.timezone, range)
    return { ok: true, fetchedAt, events: selectIntervals(source, events, range) }
  }
}
