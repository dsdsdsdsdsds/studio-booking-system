import { HOUR } from '@studio-booking/core'
import type { FeedSnapshot } from '@studio-booking/core'
import { describe, expect, it } from 'vitest'
import type { CalendarProvider } from '../src/calendar/provider'
import { SlotsQueryError, getSlots, parseBound } from '../src/slots/service'
import type { SlotsQuery } from '../src/slots/service'
import { NOW, TZ, defaultFeeds, deps, fresh, iv, tenantConfig, wed, zh } from './fixtures'

const query = (overrides: Partial<SlotsQuery> = {}): SlotsQuery => ({
  tenantSlug: 'default',
  offer: 'einzelstunde',
  ...overrides,
})

const brief = (slots: { localStart: string; location: string }[]) =>
  slots.map((s) => `${s.localStart.slice(11)} ${s.location}`)

async function errorCode(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise
    return null
  } catch (error) {
    return error instanceof SlotsQueryError ? error.code : 'other'
  }
}

describe('getSlots', () => {
  it('returns the slots of all active locations with location, studio and room', async () => {
    const result = await getSlots(deps(), query())
    expect(brief(result.slots)).toEqual([
      ...['09:00 zug', '09:30 zug', '10:00 zug', '10:30 zug', '11:00 zug'],
      ...['14:00 zuerich', '14:30 zuerich', '15:00 zuerich', '15:30 zuerich', '16:00 zuerich'],
    ])
    expect(result.slots[0]).toEqual({
      start: '2026-12-09T08:00:00.000Z',
      end: '2026-12-09T09:00:00.000Z',
      localStart: '2026-12-09T09:00',
      location: 'zug',
      // English is the default language of translated texts.
      area: '5 minutes on foot from Zug station',
      studioId: 'mojo',
      roomId: 'mojo-1',
    })
    expect(result.offer.name).toBe('Private session')

    const german = await getSlots(deps(), query({ locale: 'de' }))
    expect(german.slots[0]?.area).toBe('5 Gehminuten vom Bahnhof Zug')
    expect(german.offer.name).toBe('Einzelstunde')
    expect(result.timezone).toBe(TZ)
    expect(result.locations).toEqual([
      { slug: 'zug', name: 'Zug' },
      { slug: 'zuerich', name: 'Zürich' },
    ])
    expect(result.offer).toEqual({
      slug: 'einzelstunde',
      name: 'Private session',
      durationMinutes: 60,
      priceRappen: 14_000,
      currency: 'CHF',
    })
  })

  it('filters by location and uses the duration of the offer', async () => {
    const result = await getSlots(deps(), query({ locations: ['zug'], offer: 'assessment' }))
    expect(brief(result.slots)).toEqual(['09:00 zug', '09:30 zug', '10:00 zug', '10:30 zug'])
    expect(result.slots[0]!.end).toBe('2026-12-09T09:30:00.000Z')
  })

  it('uses the second room when the first one is occupied', async () => {
    const feeds = { ...defaultFeeds(), 'feed-mojo-1': fresh([iv(wed(8), wed(20))]) }
    const result = await getSlots(deps({ feeds }), query({ locations: ['zug'] }))
    expect(result.slots).toHaveLength(5)
    expect(result.slots.every((s) => s.roomId === 'mojo-2')).toBe(true)
  })

  it('treats stale, unreachable and failing room feeds as occupied', async () => {
    const stale: FeedSnapshot = { ok: true, fetchedAt: NOW - 2 * HOUR, events: [] }
    const unreachable: FeedSnapshot = { ok: false, fetchedAt: null, events: [] }
    const feeds = { ...defaultFeeds(), 'feed-mojo-1': stale, 'feed-mojo-2': unreachable }
    const result = await getSlots(deps({ feeds }), query())
    expect(brief(result.slots).filter((s) => s.endsWith('zug'))).toEqual([])
    expect(result.slots).toHaveLength(5)

    const inner = deps()
    const throwing: CalendarProvider = {
      getFeed: (source, range) => {
        if (source.role === 'room') throw new Error('boom')
        return inner.calendar.getFeed(source, range)
      },
    }
    const none = await getSlots({ ...inner, calendar: throwing }, query())
    expect(none.slots).toEqual([])
  })

  it('treats a room without calendar source as occupied', async () => {
    const config = tenantConfig()
    for (const room of config.locations[0]!.studios[0]!.rooms) room.calendarSource = null
    const result = await getSlots(deps({ config }), query({ locations: ['zug'] }))
    expect(result.slots).toEqual([])
  })

  it('subtracts own blockings', async () => {
    const feeds = { ...defaultFeeds(), blocked: fresh([iv(wed(9), wed(11))]) }
    const result = await getSlots(deps({ feeds }), query({ locations: ['zug'] }))
    expect(brief(result.slots)).toEqual(['11:00 zug'])
  })

  it('open requests do not block by default, only confirmed appointments do', async () => {
    const request = { locationId: 'loc-zug', start: wed(10), end: wed(11) }
    const open = await getSlots(
      deps({ commitments: [{ ...request, kind: 'pending', expiresAt: NOW + HOUR }] }),
      query({ locations: ['zug'] }),
    )
    expect(open.slots).toHaveLength(5)

    const confirmed = await getSlots(
      deps({ commitments: [{ ...request, kind: 'confirmed' }] }),
      query({ locations: ['zug'] }),
    )
    expect(brief(confirmed.slots)).toEqual(['09:00 zug', '11:00 zug'])
  })

  it('open requests hold their slot until they expire, if the tenant is set up that way', async () => {
    const config = tenantConfig()
    config.settings = { ...config.settings, pendingRequestsBlock: true }
    const pending = {
      locationId: 'loc-zug',
      start: wed(10),
      end: wed(11),
      kind: 'pending' as const,
    }
    const open = await getSlots(
      deps({ config, commitments: [{ ...pending, expiresAt: NOW + HOUR }] }),
      query({ locations: ['zug'] }),
    )
    expect(brief(open.slots)).toEqual(['09:00 zug', '11:00 zug'])

    const expired = await getSlots(
      deps({ config, commitments: [{ ...pending, expiresAt: NOW - 1 }] }),
      query({ locations: ['zug'] }),
    )
    expect(expired.slots).toHaveLength(5)
  })

  it('keeps the travel buffer to an appointment at a location that was not requested', async () => {
    // Confirmed in Zug 11:00–12:00 → Zürich possible from 14:00; with 12:00–13:00 from 15:00.
    const feeds = { ...defaultFeeds(), 'avail-zug': fresh([iv(wed(9), wed(13))]) }
    const commitments = [
      { locationId: 'loc-zug', start: wed(12), end: wed(13), kind: 'confirmed' as const },
    ]
    const result = await getSlots(deps({ feeds, commitments }), query({ locations: ['zuerich'] }))
    expect(brief(result.slots)).toEqual(['15:00 zuerich', '15:30 zuerich', '16:00 zuerich'])
  })

  it('limits to the requested range (plain dates are whole days in Europe/Zurich)', async () => {
    const feeds = {
      ...defaultFeeds(),
      'avail-zug': fresh([iv(wed(9), wed(11)), iv(zh(2026, 12, 10, 9), zh(2026, 12, 10, 11))]),
    }
    const all = await getSlots(deps({ feeds }), query({ locations: ['zug'] }))
    expect(all.slots).toHaveLength(6)

    const thursday = await getSlots(
      deps({ feeds }),
      query({ locations: ['zug'], from: '2026-12-10', to: '2026-12-10' }),
    )
    expect(thursday.slots.map((s) => s.localStart)).toEqual([
      '2026-12-10T09:00',
      '2026-12-10T09:30',
      '2026-12-10T10:00',
    ])
    expect(thursday.from).toBe('2026-12-09T23:00:00.000Z')
    expect(thursday.to).toBe('2026-12-10T23:00:00.000Z')

    const exact = await getSlots(
      deps({ feeds }),
      query({
        locations: ['zug'],
        from: '2026-12-09T09:30:00+01:00',
        to: '2026-12-09T10:00:00+01:00',
      }),
    )
    expect(exact.slots.map((s) => s.localStart)).toEqual(['2026-12-09T09:30'])
  })

  it('never offers anything before the lead time or beyond the horizon', async () => {
    const feeds = {
      ...defaultFeeds(),
      'avail-zug': fresh([iv(NOW, NOW + 60 * 24 * HOUR)]),
    }
    const result = await getSlots(deps({ feeds }), query({ locations: ['zug'], to: '2027-06-30' }))
    const first = Date.parse(result.slots[0]!.start)
    const last = Date.parse(result.slots[result.slots.length - 1]!.start)
    expect(first).toBe(NOW + 24 * HOUR)
    expect(last).toBe(NOW + 42 * 24 * HOUR)
  })

  it('rejects unknown tenant, offer and location as well as locations in preparation', async () => {
    expect(await errorCode(getSlots(deps(), query({ tenantSlug: 'nope' })))).toBe('unknown_tenant')
    expect(await errorCode(getSlots(deps(), query({ offer: 'nope' })))).toBe('unknown_offer')
    expect(await errorCode(getSlots(deps(), query({ offer: 'trainingsgruppe' })))).toBe(
      'unknown_offer',
    )
    expect(await errorCode(getSlots(deps(), query({ locations: ['basel'] })))).toBe(
      'unknown_location',
    )
    expect(await errorCode(getSlots(deps(), query({ locations: ['bern'] })))).toBe(
      'unknown_location',
    )
  })

  it('rejects invalid ranges', async () => {
    expect(await errorCode(getSlots(deps(), query({ from: 'tomorrow' })))).toBe('invalid_range')
    expect(await errorCode(getSlots(deps(), query({ from: '2026-02-31' })))).toBe('invalid_range')
    expect(await errorCode(getSlots(deps(), query({ from: '2026-12-09T09:00:00' })))).toBe(
      'invalid_range',
    )
    expect(await errorCode(getSlots(deps(), query({ from: '2026-12-10', to: '2026-12-09' })))).toBe(
      'invalid_range',
    )
  })
})

describe('parseBound', () => {
  it('interprets plain dates in the given time zone, also on days with a time change', () => {
    expect(parseBound('2027-03-28', TZ, 'from')).toBe(Date.UTC(2027, 2, 27, 23))
    expect(parseBound('2027-03-28', TZ, 'to')).toBe(Date.UTC(2027, 2, 28, 22))
    expect(parseBound('2026-10-25', TZ, 'to') - parseBound('2026-10-25', TZ, 'from')).toBe(
      25 * HOUR,
    )
  })

  it('accepts date-times with offset or Z', () => {
    expect(parseBound('2026-12-09T09:00:00+01:00', TZ, 'from')).toBe(Date.UTC(2026, 11, 9, 8))
    expect(parseBound('2026-12-09T08:00Z', TZ, 'to')).toBe(Date.UTC(2026, 11, 9, 8))
  })
})

describe('getSlots – availability mode «unless blocked»', () => {
  function config() {
    const tenant = tenantConfig()
    tenant.settings = { ...tenant.settings, availabilityMode: 'unless_blocked' }
    // No «available» calendars at all: only rooms and the «blocked» calendar are read.
    for (const location of tenant.locations) location.availabilitySources = []
    return tenant
  }

  it('offers the free room time at every location without an «available» calendar', async () => {
    const feeds = defaultFeeds()
    delete feeds['avail-zug']
    delete feeds['avail-zuerich']
    const result = await getSlots(
      deps({ config: config(), feeds }),
      query({ from: '2026-12-09', to: '2026-12-09' }),
    )
    // Opening hours 08:00–20:00 at both locations.
    expect(result.slots.filter((s) => s.location === 'zug')).toHaveLength(23)
    expect(result.slots.filter((s) => s.location === 'zuerich')).toHaveLength(23)
  })

  it('still honours the «blocked» calendar', async () => {
    const feeds = { ...defaultFeeds(), blocked: fresh([iv(wed(8), wed(18))]) }
    const result = await getSlots(
      deps({ config: config(), feeds }),
      query({ locations: ['zug'], from: '2026-12-09', to: '2026-12-09' }),
    )
    expect(brief(result.slots)).toEqual(['18:00 zug', '18:30 zug', '19:00 zug'])
  })
})
