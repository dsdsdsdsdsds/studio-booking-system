import { HOUR } from '@studio-booking/core'
import { describe, expect, it } from 'vitest'
import { CalendarFetchError } from '../../src/calendar/errors'
import { IcalCalendarProvider, expandIcalFeed } from '../../src/calendar/ical'
import { NOW, TZ, iv, zh } from '../fixtures'
import { failure, fakeFetch, fixture, hangingFetch, local, response, source } from './helpers'

const december = iv(zh(2026, 12, 7), zh(2026, 12, 21))

function calendar(...events: string[]): string {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN', ...events, 'END:VCALENDAR'].join(
    '\r\n',
  )
}

function vevent(...lines: string[]): string {
  return [
    'BEGIN:VEVENT',
    'UID:x@example.test',
    'DTSTAMP:20261201T080000Z',
    ...lines,
    'END:VEVENT',
  ].join('\r\n')
}

describe('expandIcalFeed: time values', () => {
  const events = expandIcalFeed(fixture('ical/zones.ics'), TZ, december)

  it('reads TZID, UTC and floating times (floating = Europe/Zurich)', () => {
    expect(events.filter((e) => !e.allDay && e.end > e.start).map(local)).toEqual([
      '2026-12-09 09:00–10:00', // TZID=Europe/Zurich
      '2026-12-09 13:00–14:00', // 12:00Z
      '2026-12-09 15:00–16:00', // floating
      '2026-12-09 18:00–19:00', // 12:00 America/New_York
      '2026-12-10 08:00–09:30', // DURATION
    ])
    expect(events[0]).toEqual({
      start: Date.UTC(2026, 11, 9, 8),
      end: Date.UTC(2026, 11, 9, 9),
      allDay: false,
      transparent: false,
      declined: false,
      status: 'confirmed',
    })
  })

  it('reads all-day events as whole local days, one day if DTEND is missing', () => {
    expect(events.filter((e) => e.allDay)).toEqual([
      expect.objectContaining({ start: zh(2026, 12, 11), end: zh(2026, 12, 12) }),
      expect.objectContaining({ start: zh(2026, 12, 14), end: zh(2026, 12, 15) }),
    ])
  })

  it('gives an event without end or duration no length', () => {
    const instant = events.find((e) => e.start === zh(2026, 12, 15, 9))
    expect(instant?.end).toBe(instant?.start)
  })

  it('only returns events touching the range', () => {
    const day = iv(zh(2026, 12, 10), zh(2026, 12, 11))
    expect(expandIcalFeed(fixture('ical/zones.ics'), TZ, day).map(local)).toEqual([
      '2026-12-10 08:00–09:30',
    ])
  })

  it('uses the VTIMEZONE of the feed for non-IANA zone names (Outlook)', () => {
    const range = iv(zh(2026, 12, 1), zh(2027, 8, 1))
    expect(expandIcalFeed(fixture('ical/outlook.ics'), TZ, range)).toEqual([
      expect.objectContaining({ start: Date.UTC(2026, 11, 9, 8), end: Date.UTC(2026, 11, 9, 9) }),
      expect.objectContaining({ start: Date.UTC(2027, 6, 1, 7), end: Date.UTC(2027, 6, 1, 8) }),
    ])
  })

  it('handles folded lines and CRLF line endings', () => {
    const feed = calendar(
      vevent(
        'DTSTART;TZID=Europe/Zurich:2026120',
        ' 9T090000',
        'DTEND;TZID=Europe/Zurich:20261209T100000',
        'SUMMARY:A very long summary that a producer folded',
        '  over two lines',
      ),
    )
    expect(expandIcalFeed(feed, TZ, december).map(local)).toEqual(['2026-12-09 09:00–10:00'])
  })
})

describe('expandIcalFeed: series', () => {
  const feed = fixture('ical/series.ics')

  it('keeps the wall-clock time across the end of summer time, with EXDATE and overrides', () => {
    const events = expandIcalFeed(feed, TZ, iv(zh(2026, 10, 1), zh(2026, 12, 31)))
    const timed = events.filter((e) => !e.allDay && e.status !== 'cancelled')
    expect(timed.map(local)).toEqual([
      '2026-10-13 09:00–10:00',
      '2026-10-20 09:00–10:00',
      '2026-10-23 18:00–19:00', // 16:00Z in summer time
      '2026-10-25 17:00–18:00', // 16:00Z in winter time; 24 October is excluded
      '2026-10-26 17:00–18:00',
      '2026-10-27 14:00–15:30', // moved by RECURRENCE-ID; the original 09:00 is gone
      // 3 November: EXDATE; 10 November: cancelled override
      '2026-11-17 09:00–10:00',
      '2026-11-24 09:00–10:00', // UNTIL is inclusive
    ])
    // Same wall-clock time, different UTC time before and after 25 October.
    expect(timed[1]?.start).toBe(Date.UTC(2026, 9, 20, 7))
    expect(timed[6]?.start).toBe(Date.UTC(2026, 10, 17, 8))
  })

  it('returns a cancelled override as cancelled instead of the original occurrence', () => {
    const range = iv(zh(2026, 11, 10), zh(2026, 11, 11))
    expect(expandIcalFeed(feed, TZ, range)).toEqual([
      expect.objectContaining({ start: zh(2026, 11, 10, 9), status: 'cancelled' }),
    ])
  })

  it('finds a moved occurrence even if its original time is outside the range', () => {
    const afternoon = iv(zh(2026, 10, 27, 12), zh(2026, 10, 27, 18))
    expect(expandIcalFeed(feed, TZ, afternoon).map(local)).toEqual(['2026-10-27 14:00–15:30'])
    const morning = iv(zh(2026, 10, 27, 6), zh(2026, 10, 27, 12))
    expect(expandIcalFeed(feed, TZ, morning)).toEqual([])
  })

  it('keeps the wall-clock time across the start of summer time and honours COUNT', () => {
    const events = expandIcalFeed(feed, TZ, iv(zh(2027, 3, 1), zh(2027, 6, 1)))
    expect(events.map(local)).toEqual([
      '2027-03-22 08:00–09:15',
      '2027-03-29 08:00–09:15',
      '2027-04-05 08:00–09:15',
    ])
    expect(events.map((e) => e.start)).toEqual([
      Date.UTC(2027, 2, 22, 7),
      Date.UTC(2027, 2, 29, 6),
      Date.UTC(2027, 3, 5, 6),
    ])
  })

  it('expands all-day series to whole local days, including the 25-hour day', () => {
    const events = expandIcalFeed(feed, TZ, iv(zh(2026, 10, 1), zh(2026, 12, 1)))
    const allDay = events.filter((e) => e.allDay)
    expect(allDay.map((e) => [e.start, e.end])).toEqual([
      [zh(2026, 10, 24), zh(2026, 10, 25)],
      [zh(2026, 10, 25), zh(2026, 10, 26)],
      [zh(2026, 10, 26), zh(2026, 10, 27)],
    ])
    expect(allDay.map((e) => (e.end - e.start) / HOUR)).toEqual([24, 25, 24])
  })

  it('expands an old open-ended series only inside the range', () => {
    const feedText = calendar(
      vevent(
        'DTSTART;TZID=Europe/Zurich:20150105T180000',
        'DTEND;TZID=Europe/Zurich:20150105T190000',
        'RRULE:FREQ=WEEKLY;BYDAY=MO,TH',
      ),
    )
    const week = iv(zh(2026, 12, 7), zh(2026, 12, 14))
    expect(expandIcalFeed(feedText, TZ, week).map(local)).toEqual([
      '2026-12-07 18:00–19:00',
      '2026-12-10 18:00–19:00',
    ])
  })

  it('supports additional dates (RDATE)', () => {
    const feedText = calendar(
      vevent(
        'DTSTART;TZID=Europe/Zurich:20261209T090000',
        'DTEND;TZID=Europe/Zurich:20261209T100000',
        'RDATE;TZID=Europe/Zurich:20261211T140000',
      ),
    )
    expect(expandIcalFeed(feedText, TZ, december).map(local)).toEqual([
      '2026-12-09 09:00–10:00',
      '2026-12-11 14:00–15:00',
    ])
  })
})

describe('expandIcalFeed: status flags', () => {
  it('reports cancelled, «free» and tentative events with their flags', () => {
    const events = expandIcalFeed(fixture('ical/status.ics'), TZ, december)
    expect(
      events.map((e) => [local(e).slice(11), e.status, e.transparent, e.allDay].join(' ')),
    ).toEqual([
      '09:00–10:00 confirmed false false',
      '10:00–11:00 cancelled false false',
      '11:00–12:00 confirmed true false',
      '13:00–14:00 tentative false false',
      '00:00 – 2026-12-11 00:00 confirmed false true',
    ])
  })
})

describe('expandIcalFeed: unreadable feeds', () => {
  const parseFailure = (text: string) => {
    try {
      expandIcalFeed(text, TZ, december)
    } catch (error) {
      return error instanceof CalendarFetchError ? error.kind : 'other'
    }
    return 'no error'
  }

  it('accepts a calendar without events', () => {
    expect(expandIcalFeed(calendar(), TZ, december)).toEqual([])
  })

  it('rejects anything that is not a calendar', () => {
    expect(parseFailure('<html><body>Login required</body></html>')).toBe('parse')
    expect(parseFailure('')).toBe('parse')
    expect(parseFailure('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:1')).toBe('parse')
    expect(parseFailure(vevent('DTSTART:20261209T090000Z'))).toBe('parse')
  })

  it('rejects an event without start, an unknown zone and «this and future» overrides', () => {
    expect(parseFailure(calendar(vevent('SUMMARY:no start')))).toBe('parse')
    expect(parseFailure(calendar(vevent('DTSTART;TZID=Mars/Olympus_Mons:20261209T090000')))).toBe(
      'parse',
    )
    expect(
      parseFailure(
        calendar(
          vevent(
            'RECURRENCE-ID;RANGE=THISANDFUTURE:20261209T090000Z',
            'DTSTART:20261209T100000Z',
            'DTEND:20261209T110000Z',
          ),
        ),
      ),
    ).toBe('parse')
  })

  it('does not leak feed content in the error message', () => {
    try {
      expandIcalFeed('SECRET-LINE-WITHOUT-COLON', TZ, december)
    } catch (error) {
      expect((error as Error).message).not.toContain('SECRET')
    }
  })

  it('rejects a runaway series instead of looping', () => {
    const feedText = calendar(
      vevent('DTSTART:20200101T000000Z', 'DTEND:20200101T000001Z', 'RRULE:FREQ=SECONDLY'),
    )
    expect(parseFailure(feedText)).toBe('parse')
  })
})

describe('IcalCalendarProvider', () => {
  const provider = (fetch: Parameters<typeof fakeFetch>[0] | typeof hangingFetch, timeoutMs = 50) =>
    new IcalCalendarProvider({
      fetch: fetch === hangingFetch ? hangingFetch : fakeFetch(fetch as never).fetch,
      now: () => NOW,
      timezone: TZ,
      timeoutMs,
    })

  it('loads the feed with a GET request and returns the occupancies', async () => {
    const http = fakeFetch(() => response(200, fixture('ical/status.ics')))
    const feed = await new IcalCalendarProvider({
      fetch: http.fetch,
      now: () => NOW,
      timezone: TZ,
    }).getFeed(source(), december)

    expect(http.calls).toEqual([
      {
        url: 'https://calendar.example.test/feed.ics',
        method: 'GET',
        headers: { accept: 'text/calendar' },
        body: undefined,
      },
    ])
    expect(feed.ok).toBe(true)
    expect(feed.fetchedAt).toBe(NOW)
    // Occupancy feed: only the cancelled event is left out.
    expect(feed.events.map(local)).toEqual([
      '2026-12-09 09:00–10:00',
      '2026-12-09 11:00–12:00',
      '2026-12-09 13:00–14:00',
      '2026-12-10 00:00 – 2026-12-11 00:00',
    ])
  })

  it('applies the release-window policy to «available» calendars', async () => {
    const feed = await provider(() => response(200, fixture('ical/status.ics'))).getFeed(
      source({ role: 'own_availability' }),
      december,
    )
    expect(feed.events.map(local)).toEqual(['2026-12-09 09:00–10:00'])
  })

  it('accepts webcal:// links', async () => {
    const http = fakeFetch(() => response(200, calendar()))
    await new IcalCalendarProvider({ fetch: http.fetch, now: () => NOW, timezone: TZ }).getFeed(
      source({ externalRef: 'webcal://calendar.example.test/feed.ics' }),
      december,
    )
    expect(http.calls[0]?.url).toBe('https://calendar.example.test/feed.ics')
  })

  it.each([401, 403, 404, 500, 503])('fails on HTTP %i', async (status) => {
    const error = await failure(
      provider(() => response(status, 'nope')).getFeed(source(), december),
    )
    expect(error).toBeInstanceOf(CalendarFetchError)
    expect(error).toMatchObject({ kind: 'http', status })
  })

  it('fails on an unparsable body, a network error and a timeout', async () => {
    const html = provider(() => response(200, '<html>Sign in</html>'))
    expect(await failure(html.getFeed(source(), december))).toMatchObject({ kind: 'parse' })

    const offline = provider(() => {
      throw new Error('getaddrinfo ENOTFOUND calendar.example.test')
    })
    const networkError = await failure(offline.getFeed(source(), december))
    expect(networkError).toMatchObject({ kind: 'network' })
    expect((networkError as Error).message).not.toContain('example.test')

    const slow = provider(hangingFetch, 20)
    expect(await failure(slow.getFeed(source(), december))).toMatchObject({ kind: 'timeout' })
  })

  it('rejects references that are not http(s) URLs without making a request', async () => {
    const http = fakeFetch(() => response(200, calendar()))
    const ical = new IcalCalendarProvider({ fetch: http.fetch, now: () => NOW, timezone: TZ })
    for (const externalRef of ['not a url', 'file:///etc/passwd', 'ftp://example.test/feed.ics']) {
      const error = await failure(ical.getFeed(source({ externalRef }), december))
      expect(error).toMatchObject({ kind: 'invalid_source' })
    }
    expect(http.calls).toEqual([])
  })
})
