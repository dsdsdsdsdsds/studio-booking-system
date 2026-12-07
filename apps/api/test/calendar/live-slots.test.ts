import { MINUTE } from '@studio-booking/core'
import { describe, expect, it } from 'vitest'
import { createCalendarProvider } from '../../src/calendar/factory'
import type { CalendarSource } from '../../src/calendar/provider'
import { InMemorySlotsRepository } from '../../src/slots/in-memory-repository'
import { getSlots } from '../../src/slots/service'
import { NOW, TZ, tenantConfig } from '../fixtures'
import { fakeFetch, response } from './helpers'

const feedUrl = (name: string) => `https://feeds.example.test/${name}.ics`

function ics(...events: [start: string, end: string][]): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//test//EN',
    ...events.flatMap(([start, end], i) => [
      'BEGIN:VEVENT',
      `UID:${i}@example.test`,
      'DTSTAMP:20261201T080000Z',
      `DTSTART;TZID=Europe/Zurich:${start}`,
      `DTEND;TZID=Europe/Zurich:${end}`,
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
  ].join('\r\n')
}

/** The default tenant, but every calendar source is an iCal feed. */
function icalTenant() {
  const config = tenantConfig()
  const toIcal = (source: CalendarSource): CalendarSource => ({
    ...source,
    type: 'ical',
    externalRef: feedUrl(source.id),
  })
  config.blockedSources = config.blockedSources.map(toIcal)
  for (const location of config.locations) {
    location.availabilitySources = location.availabilitySources.map(toIcal)
    for (const studio of location.studios) {
      for (const room of studio.rooms) {
        if (room.calendarSource) room.calendarSource = toIcal(room.calendarSource)
      }
    }
  }
  return config
}

function setup() {
  const clock = { now: NOW }
  const feeds: Record<string, string | number> = {
    // Available on Wednesday 9 December, 09:00–12:00 in Zug and 14:00–17:00 in Zürich.
    [feedUrl('avail-zug')]: ics(['20261209T090000', '20261209T120000']),
    [feedUrl('avail-zuerich')]: ics(['20261209T140000', '20261209T170000']),
    [feedUrl('blocked')]: ics(),
    // Room 1 in Zug is occupied 09:00–10:00, room 2 has no working feed.
    [feedUrl('feed-mojo-1')]: ics(['20261209T090000', '20261209T100000']),
    [feedUrl('feed-mojo-2')]: 404,
    [feedUrl('feed-xoxo-1')]: ics(),
  }
  const warnings: string[] = []
  const http = fakeFetch((call) => {
    const feed = feeds[call.url]
    return typeof feed === 'string' ? response(200, feed) : response(feed ?? 404)
  })
  const calendar = createCalendarProvider(
    { mode: 'live', cacheTtlSeconds: 120, fetchTimeoutMs: 1000 },
    { fetch: http.fetch, now: () => clock.now, timezone: TZ, warn: (m) => warnings.push(m) },
  )
  // The start-up warning about missing Google credentials is covered in factory.test.ts.
  warnings.length = 0
  const deps = {
    repository: new InMemorySlotsRepository({ default: icalTenant() }),
    calendar,
    now: () => clock.now,
  }
  const slots = async () => {
    const result = await getSlots(deps, { tenantSlug: 'default', offer: 'einzelstunde' })
    return result.slots.map((s) => `${s.localStart.slice(11)} ${s.location} ${s.roomId}`)
  }
  return { clock, feeds, http, slots, warnings }
}

describe('slots from live calendar feeds', () => {
  it('combines own availability and room occupancies read from iCal feeds', async () => {
    const { slots, http } = setup()
    expect(await slots()).toEqual([
      ...['10:00 zug mojo-1', '10:30 zug mojo-1', '11:00 zug mojo-1'],
      ...['14:00 zuerich xoxo-1', '14:30 zuerich xoxo-1', '15:00 zuerich xoxo-1'],
      ...['15:30 zuerich xoxo-1', '16:00 zuerich xoxo-1'],
    ])
    // A second query within the cache lifetime does not load any feed again.
    const requests = http.calls.length
    expect(requests).toBe(6)
    await slots()
    expect(http.calls).toHaveLength(requests)
  })

  it('keeps offering slots from the last good state for one hour, then hides them', async () => {
    const { slots, clock, feeds, warnings } = setup()
    expect((await slots()).filter((s) => s.includes('zug'))).toHaveLength(3)
    // Room 2 never had a working feed; that is reported once, without the feed URL.
    expect(warnings).toEqual(['Calendar source feed-mojo-2 (ical, room): http: HTTP 404'])

    // The room feed in Zug breaks (now an HTML login page).
    feeds[feedUrl('feed-mojo-1')] = '<html>Please sign in</html>'
    clock.now = NOW + 30 * MINUTE
    expect((await slots()).filter((s) => s.includes('zug'))).toHaveLength(3)

    clock.now = NOW + 61 * MINUTE
    const later = await slots()
    expect(later.filter((s) => s.includes('zug'))).toEqual([])
    expect(later.filter((s) => s.includes('zuerich'))).toHaveLength(5)

    // Once the feed works again, the slots are back.
    feeds[feedUrl('feed-mojo-1')] = ics()
    clock.now = NOW + 70 * MINUTE
    expect((await slots()).filter((s) => s.includes('zug'))).toHaveLength(5)

    // Each problem is logged once, however often the feed is retried.
    expect(warnings).toEqual([
      'Calendar source feed-mojo-2 (ical, room): http: HTTP 404',
      'Calendar source feed-mojo-1 (ical, room): parse: feed is not valid iCalendar',
      'Calendar source feed-mojo-1 (ical, room): readable again',
    ])
  })

  it('offers nothing while the «blocked» calendar cannot be read', async () => {
    const { slots, feeds } = setup()
    feeds[feedUrl('blocked')] = 500
    expect(await slots()).toEqual([])
  })
})
