import { DAY, HOUR, MINUTE } from '@studio-booking/core'
import type { FeedSnapshot, Interval } from '@studio-booking/core'
import { describe, expect, it } from 'vitest'
import { CachingCalendarProvider } from '../../src/calendar/caching'
import { CalendarFetchError } from '../../src/calendar/errors'
import type {
  CalendarProvider,
  CalendarSource,
  CalendarSyncRecorder,
  CalendarSyncResult,
} from '../../src/calendar/provider'
import { NOW, iv, wed } from '../fixtures'
import { source } from './helpers'

const TTL = 2 * MINUTE
const range = iv(NOW, NOW + 7 * DAY)

/** Upstream provider under test control: returns `events`, or fails while `error` is set. */
class Upstream implements CalendarProvider {
  calls: { source: CalendarSource; range: Interval }[] = []
  events: Interval[] = [iv(wed(9), wed(10))]
  error: unknown = null
  gate: Promise<void> | null = null

  constructor(private readonly now: () => number) {}

  async getFeed(source: CalendarSource, range: Interval): Promise<FeedSnapshot> {
    this.calls.push({ source, range })
    if (this.gate) await this.gate
    if (this.error) throw this.error
    return { ok: true, fetchedAt: this.now(), events: this.events }
  }
}

function setup(options: { ttlMs?: number; recorder?: CalendarSyncRecorder } = {}) {
  const clock = { now: NOW }
  const now = () => clock.now
  const ical = new Upstream(now)
  const google = new Upstream(now)
  const errors: string[] = []
  const synced: { id: string; result: CalendarSyncResult }[] = []
  const cache = new CachingCalendarProvider({
    providers: { ical, google },
    now,
    ttlMs: options.ttlMs ?? TTL,
    syncRecorder: options.recorder ?? {
      recordSync: async (s, result) => void synced.push({ id: s.id, result }),
    },
    onError: (s, message) => errors.push(`${s.id}: ${message}`),
  })
  return { clock, ical, google, cache, errors, synced }
}

describe('CachingCalendarProvider', () => {
  it('never answers an edited source from what was read before the change', async () => {
    const { cache, ical, clock } = setup()
    const before = source({ id: 'a', type: 'ical', externalRef: 'https://one.example.test/a.ics' })
    await cache.getFeed(before, range)
    expect(ical.calls).toHaveLength(1)

    // Another calendar behind the same source: read again right away, although the TTL is not over.
    const after = { ...before, externalRef: 'https://two.example.test/b.ics' }
    ical.events = [iv(wed(13), wed(14))]
    expect((await cache.getFeed(after, range)).events).toEqual([iv(wed(13), wed(14))])
    expect(ical.calls).toHaveLength(2)

    // And if the new calendar cannot be read, the old one is not served as «last good state».
    const broken = { ...before, externalRef: 'https://three.example.test/c.ics' }
    ical.error = new CalendarFetchError('http', 'HTTP 503', 503)
    clock.now += MINUTE
    expect(await cache.getFeed(broken, range)).toEqual({ ok: false, fetchedAt: null, events: [] })

    // Changed options count as a change too.
    ical.error = null
    const options = { tentative: false, allDay: null, freeMarked: null, declined: null }
    await cache.getFeed({ ...after, options }, range)
    expect(ical.calls).toHaveLength(4)
  })

  it('dispatches by source type', async () => {
    const { cache, ical, google } = setup()
    await cache.getFeed(source({ id: 'a', type: 'ical' }), range)
    await cache.getFeed(source({ id: 'b', type: 'google' }), range)
    expect(ical.calls.map((c) => c.source.id)).toEqual(['a'])
    expect(google.calls.map((c) => c.source.id)).toEqual(['b'])
  })

  it('serves repeated queries from the cache until the TTL has passed', async () => {
    const { cache, ical, clock } = setup()
    const first = await cache.getFeed(source(), range)
    expect(first).toEqual({ ok: true, fetchedAt: NOW, events: [iv(wed(9), wed(10))] })

    clock.now = NOW + TTL - 1
    const second = await cache.getFeed(source(), iv(clock.now, clock.now + 7 * DAY))
    expect(second.fetchedAt).toBe(NOW)
    expect(ical.calls).toHaveLength(1)

    clock.now = NOW + TTL
    const third = await cache.getFeed(source(), range)
    expect(third.fetchedAt).toBe(NOW + TTL)
    expect(ical.calls).toHaveLength(2)
  })

  it('fetches a window covering the booking horizon and filters per query', async () => {
    const { cache, ical } = setup()
    ical.events = [iv(wed(9), wed(10)), iv(wed(9) + 20 * DAY, wed(10) + 20 * DAY)]
    const feed = await cache.getFeed(source(), range)
    expect(feed.events).toEqual([iv(wed(9), wed(10))])
    expect(ical.calls[0]?.range).toEqual(iv(NOW, NOW + 43 * DAY))

    // The default query of the API (now … horizon + duration) is covered by the same fetch.
    const horizon = await cache.getFeed(source(), iv(NOW, NOW + 42 * DAY + 90 * MINUTE))
    expect(horizon.events).toHaveLength(2)
    expect(ical.calls).toHaveLength(1)
  })

  it('fetches again if a query reaches beyond the cached window', async () => {
    const { cache, ical } = setup()
    await cache.getFeed(source(), range)
    const far = iv(NOW + 50 * DAY, NOW + 60 * DAY)
    expect((await cache.getFeed(source(), far)).ok).toBe(true)
    expect(ical.calls).toHaveLength(2)
    expect(ical.calls[1]?.range).toEqual(iv(NOW, NOW + 61 * DAY))
  })

  it('keeps sources and tenants apart', async () => {
    const { cache, ical } = setup()
    await cache.getFeed(source({ id: 'a' }), range)
    await cache.getFeed(source({ id: 'b' }), range)
    await cache.getFeed(source({ id: 'a', tenantId: 'tenant-2' }), range)
    await cache.getFeed(source({ id: 'a' }), range)
    expect(ical.calls).toHaveLength(3)
  })

  it('shares one fetch between concurrent queries', async () => {
    const { cache, ical } = setup()
    let open!: () => void
    ical.gate = new Promise((resolve) => (open = resolve))
    const both = Promise.all([cache.getFeed(source(), range), cache.getFeed(source(), range)])
    open()
    const [a, b] = await both
    expect(a).toEqual(b)
    expect(ical.calls).toHaveLength(1)
  })

  describe('when a fetch fails', () => {
    it('returns the last good state with its original fetchedAt', async () => {
      const { cache, ical, clock, errors } = setup()
      await cache.getFeed(source(), range)

      ical.error = new CalendarFetchError('http', 'HTTP 503', 503)
      ical.events = []
      clock.now = NOW + 10 * MINUTE
      const stale = await cache.getFeed(source(), range)
      expect(stale).toEqual({ ok: true, fetchedAt: NOW, events: [iv(wed(9), wed(10))] })
      expect(errors).toEqual(['source-1: http: HTTP 503'])

      // Still the original time much later: the core will discard it as stale after 1 h.
      clock.now = NOW + 3 * HOUR
      expect((await cache.getFeed(source(), range)).fetchedAt).toBe(NOW)
    })

    it('advances fetchedAt only once a fetch succeeds again', async () => {
      const { cache, ical, clock } = setup()
      await cache.getFeed(source(), range)
      ical.error = new CalendarFetchError('timeout', 'no response within 10000 ms')
      clock.now = NOW + 30 * MINUTE
      expect((await cache.getFeed(source(), range)).fetchedAt).toBe(NOW)

      ical.error = null
      ical.events = [iv(wed(14), wed(15))]
      clock.now = NOW + 40 * MINUTE
      expect(await cache.getFeed(source(), range)).toEqual({
        ok: true,
        fetchedAt: NOW + 40 * MINUTE,
        events: [iv(wed(14), wed(15))],
      })
    })

    it('reports the feed as unreachable if there has never been a good state', async () => {
      const { cache, ical } = setup()
      ical.error = new Error('boom with https://secret.example.test/token')
      const feed = await cache.getFeed(source(), range)
      expect(feed).toEqual({ ok: false, fetchedAt: null, events: [] })
    })

    it('does not invent data for a range the last good state does not cover', async () => {
      const { cache, ical, clock } = setup()
      await cache.getFeed(source(), range)
      ical.error = new CalendarFetchError('http', 'HTTP 500', 500)
      clock.now = NOW + TTL
      const far = await cache.getFeed(source(), iv(NOW + 50 * DAY, NOW + 60 * DAY))
      expect(far).toEqual({ ok: false, fetchedAt: NOW, events: [] })
    })

    it('treats an upstream «not ok» answer as a failure', async () => {
      const { clock } = setup()
      const flaky: CalendarProvider = {
        getFeed: async () => ({ ok: false, fetchedAt: clock.now, events: [] }),
      }
      const strict = new CachingCalendarProvider({
        providers: { ical: flaky },
        now: () => clock.now,
      })
      expect(await strict.getFeed(source(), range)).toEqual({
        ok: false,
        fetchedAt: null,
        events: [],
      })
    })

    it('waits before trying again instead of hammering a failing calendar', async () => {
      const { cache, ical, clock } = setup()
      ical.error = new CalendarFetchError('http', 'HTTP 500', 500)
      await cache.getFeed(source(), range)
      clock.now = NOW + TTL - 1
      await cache.getFeed(source(), range)
      expect(ical.calls).toHaveLength(1)
      clock.now = NOW + TTL
      await cache.getFeed(source(), range)
      expect(ical.calls).toHaveLength(2)
    })

    it('never passes unexpected error details on', async () => {
      const { cache, ical, errors, synced } = setup()
      ical.error = new Error('connect failed for https://secret.example.test/private-token.ics')
      await cache.getFeed(source(), range)
      expect(errors).toEqual(['source-1: unexpected: calendar read failed'])
      expect(JSON.stringify(synced)).not.toContain('secret')
    })
  })

  it('makes sources without a provider for their type unreachable', async () => {
    const clock = { now: NOW }
    const errors: string[] = []
    const cache = new CachingCalendarProvider({
      providers: { ical: new Upstream(() => clock.now) },
      now: () => clock.now,
      onError: (_s, message) => errors.push(message),
    })
    const feed = await cache.getFeed(source({ type: 'google' }), range)
    expect(feed).toEqual({ ok: false, fetchedAt: null, events: [] })
    expect(errors).toEqual(['not_configured: no access configured for google'])
  })

  describe('sync status', () => {
    it('records successful and failed fetches, but not cache hits', async () => {
      const { cache, ical, clock, synced } = setup()
      await cache.getFeed(source(), range)
      await cache.getFeed(source(), range)
      ical.error = new CalendarFetchError('http', 'HTTP 404', 404)
      clock.now = NOW + TTL
      await cache.getFeed(source(), range)
      expect(synced).toEqual([
        { id: 'source-1', result: { ok: true, syncedAt: NOW } },
        { id: 'source-1', result: { ok: false, attemptedAt: NOW + TTL, error: 'http: HTTP 404' } },
      ])
    })

    it('still answers if the status cannot be stored', async () => {
      const { cache, errors } = setup({
        recorder: {
          recordSync: async () => {
            throw new Error('database is down')
          },
        },
      })
      const feed = await cache.getFeed(source(), range)
      expect(feed.ok).toBe(true)
      expect(errors).toEqual(['source-1: sync status could not be stored'])
    })
  })
})
