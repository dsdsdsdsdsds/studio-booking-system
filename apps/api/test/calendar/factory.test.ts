import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createCalendarProvider } from '../../src/calendar/factory'
import type { CalendarConfig } from '../../src/calendar/factory'
import { GOOGLE_TOKEN_URL } from '../../src/calendar/google-auth'
import { loadEnv } from '../../src/env'
import { NOW, TZ, iv, zh } from '../fixtures'
import { fakeFetch, fixture, local, response, source } from './helpers'

const range = iv(zh(2026, 12, 7), zh(2026, 12, 21))
const googleSource = source({ id: 'g', type: 'google', externalRef: 'room@example.test' })
const icalSource = source({ id: 'i', type: 'ical' })

function build(config: Partial<CalendarConfig>) {
  const warnings: string[] = []
  const http = fakeFetch((call) => {
    if (call.url === GOOGLE_TOKEN_URL) {
      return response(200, JSON.stringify({ access_token: 't', expires_in: 3600 }))
    }
    return call.url.includes('googleapis.com')
      ? response(200, fixture('google/events-page-2.json'))
      : response(200, fixture('ical/status.ics'))
  })
  const calendar = createCalendarProvider(
    { mode: 'none', cacheTtlSeconds: 120, fetchTimeoutMs: 1000, ...config },
    { fetch: http.fetch, now: () => NOW, timezone: TZ, warn: (m) => warnings.push(m) },
  )
  return { calendar, warnings, http }
}

describe('createCalendarProvider', () => {
  it('keeps every calendar unreachable by default', async () => {
    const { calendar, http, warnings } = build({})
    expect(await calendar.getFeed(icalSource, range)).toEqual({
      ok: false,
      fetchedAt: null,
      events: [],
    })
    expect(http.calls).toEqual([])
    expect(warnings).toEqual([])
  })

  it('serves made-up data in fixture mode and says so', async () => {
    const { calendar, http, warnings } = build({ mode: 'fixture' })
    const feed = await calendar.getFeed(source({ role: 'own_availability' }), range)
    expect(feed.ok).toBe(true)
    expect(feed.events.length).toBeGreaterThan(0)
    expect(http.calls).toEqual([])
    expect(warnings.join()).toContain('fixture')
  })

  it('reads Google and iCal sources in live mode', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const { calendar, warnings } = build({
      mode: 'live',
      googleServiceAccountEmail: 'reader@project.iam.example.test',
      googleServiceAccountPrivateKey: privateKey
        .export({ type: 'pkcs8', format: 'pem' })
        .toString(),
    })
    const google = await calendar.getFeed(googleSource, range)
    expect(google.events.map(local)).toEqual([
      '2026-12-10 00:00 – 2026-12-11 00:00',
      '2026-12-11 15:00–16:30',
      '2026-12-12 10:00–11:00',
      '2026-12-12 14:00–15:00',
    ])
    const ical = await calendar.getFeed(icalSource, range)
    expect(ical.ok).toBe(true)
    expect(ical.events).toHaveLength(4)
    expect(warnings).toEqual([])
  })

  it('starts in live mode without Google credentials: Google unreachable, iCal works', async () => {
    const { calendar, warnings, http } = build({ mode: 'live' })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('GOOGLE_SERVICE_ACCOUNT_EMAIL')

    expect(await calendar.getFeed(googleSource, range)).toEqual({
      ok: false,
      fetchedAt: null,
      events: [],
    })
    expect((await calendar.getFeed(icalSource, range)).ok).toBe(true)
    expect(http.calls.map((c) => c.url)).toEqual([icalSource.externalRef])
    expect(warnings[1]).toBe(
      'Calendar source g (google, room): not_configured: no access configured for google',
    )
  })

  it('starts in live mode with an unusable key and does not echo it', async () => {
    const { calendar, warnings } = build({
      mode: 'live',
      googleServiceAccountEmail: 'reader@project.iam.example.test',
      googleServiceAccountPrivateKey: 'KEY-MATERIAL',
    })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY')
    expect(warnings[0]).not.toContain('KEY-MATERIAL')
    expect((await calendar.getFeed(googleSource, range)).ok).toBe(false)
  })

  it('never logs the calendar reference of a failing source', async () => {
    const { calendar, warnings } = build({ mode: 'live' })
    await calendar.getFeed(googleSource, range)
    expect(warnings.join('\n')).not.toContain(googleSource.externalRef)
  })
})

describe('loadEnv (calendar settings)', () => {
  const base = { DATABASE_URL: 'postgres://localhost/test' }

  it('defaults to the safe mode and sensible limits', () => {
    expect(loadEnv(base)).toMatchObject({
      CALENDAR_PROVIDER: 'none',
      CALENDAR_CACHE_TTL_SECONDS: 120,
      CALENDAR_FETCH_TIMEOUT_MS: 10_000,
    })
    expect(loadEnv(base).GOOGLE_SERVICE_ACCOUNT_EMAIL).toBeUndefined()
  })

  it('maps unknown modes to the safe mode and empty credentials to «missing»', () => {
    const env = loadEnv({
      ...base,
      CALENDAR_PROVIDER: 'production',
      GOOGLE_SERVICE_ACCOUNT_EMAIL: '',
      GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: '  ',
    })
    expect(env.CALENDAR_PROVIDER).toBe('none')
    expect(env.GOOGLE_SERVICE_ACCOUNT_EMAIL).toBeUndefined()
    expect(env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY).toBeUndefined()
    expect(loadEnv({ ...base, CALENDAR_PROVIDER: 'live' }).CALENDAR_PROVIDER).toBe('live')
    expect(loadEnv({ ...base, CALENDAR_PROVIDER: 'fixture' }).CALENDAR_PROVIDER).toBe('fixture')
  })

  it('treats empty numeric settings like missing ones and rejects values out of range', () => {
    const env = loadEnv({ ...base, CALENDAR_CACHE_TTL_SECONDS: '', CALENDAR_FETCH_TIMEOUT_MS: ' ' })
    expect(env.CALENDAR_CACHE_TTL_SECONDS).toBe(120)
    expect(env.CALENDAR_FETCH_TIMEOUT_MS).toBe(10_000)
    expect(loadEnv({ ...base, CALENDAR_CACHE_TTL_SECONDS: '30' }).CALENDAR_CACHE_TTL_SECONDS).toBe(
      30,
    )
    // A cache lifetime near the maximum feed age (1 h) would make every feed look stale.
    expect(() => loadEnv({ ...base, CALENDAR_CACHE_TTL_SECONDS: '3600' })).toThrow()
    expect(() => loadEnv({ ...base, CALENDAR_FETCH_TIMEOUT_MS: 'soon' })).toThrow()
  })
})
