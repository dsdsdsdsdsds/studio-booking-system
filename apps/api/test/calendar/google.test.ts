import { createVerify, generateKeyPairSync } from 'node:crypto'
import { HOUR, MINUTE } from '@studio-booking/core'
import { beforeAll, describe, expect, it } from 'vitest'
import { CalendarFetchError } from '../../src/calendar/errors'
import { GOOGLE_CALENDAR_API, GoogleCalendarProvider } from '../../src/calendar/google'
import {
  GOOGLE_CALENDAR_READONLY_SCOPE,
  GOOGLE_TOKEN_URL,
  ServiceAccountTokenSource,
} from '../../src/calendar/google-auth'
import type { AccessTokenSource } from '../../src/calendar/google-auth'
import type { HttpResponse } from '../../src/calendar/http'
import { NOW, TZ, iv, zh } from '../fixtures'
import { failure, fakeFetch, fixture, hangingFetch, local, response, source } from './helpers'
import type { RecordedCall } from './helpers'

const CALENDAR_ID = 'room-1@group.calendar.example.test'
const EVENTS_URL = `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(CALENDAR_ID)}/events`
const range = iv(zh(2026, 12, 7), zh(2026, 12, 21))
const googleSource = (overrides = {}) =>
  source({ type: 'google', externalRef: CALENDAR_ID, ...overrides })

// Generated for each test run; no key material is stored in the repository.
let privateKey: string
let publicKey: string
beforeAll(() => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  privateKey = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString()
})

const tokenResponse = (token = 'token-1', expiresIn = 3600) =>
  response(
    200,
    JSON.stringify({ access_token: token, expires_in: expiresIn, token_type: 'Bearer' }),
  )

class StaticToken implements AccessTokenSource {
  invalidated = 0
  async getAccessToken() {
    return 'static-token'
  }
  invalidate() {
    this.invalidated++
  }
}

function provider(handler: (call: RecordedCall) => HttpResponse, auth = new StaticToken()) {
  const http = fakeFetch(handler)
  const google = new GoogleCalendarProvider({
    fetch: http.fetch,
    now: () => NOW,
    auth,
    timezone: TZ,
    timeoutMs: 50,
  })
  return { google, http, auth }
}

function pages(call: RecordedCall): HttpResponse {
  const token = new URL(call.url).searchParams.get('pageToken')
  return response(200, fixture(`google/events-page-${token === 'page-2-token' ? 2 : 1}.json`))
}

describe('ServiceAccountTokenSource', () => {
  const account = (handler: Parameters<typeof fakeFetch>[0], now: () => number = () => NOW) => {
    const http = fakeFetch(handler)
    const auth = new ServiceAccountTokenSource({
      clientEmail: 'reader@project.iam.example.test',
      privateKey,
      fetch: http.fetch,
      now,
      timeoutMs: 50,
    })
    return { auth, http }
  }

  it('exchanges a signed JWT with the read-only scope for an access token', async () => {
    const { auth, http } = account(() => tokenResponse())
    expect(await auth.getAccessToken()).toBe('token-1')

    const call = http.calls[0]!
    expect(call.url).toBe(GOOGLE_TOKEN_URL)
    expect(call.method).toBe('POST')
    expect(call.headers['content-type']).toBe('application/x-www-form-urlencoded')
    const form = new URLSearchParams(call.body)
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer')

    const [header, claims, signature] = form.get('assertion')!.split('.') as [
      string,
      string,
      string,
    ]
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({
      alg: 'RS256',
      typ: 'JWT',
    })
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toEqual({
      iss: 'reader@project.iam.example.test',
      scope: GOOGLE_CALENDAR_READONLY_SCOPE,
      aud: GOOGLE_TOKEN_URL,
      iat: NOW / 1000,
      exp: NOW / 1000 + 3600,
    })
    expect(GOOGLE_CALENDAR_READONLY_SCOPE).toMatch(/calendar\.readonly$/)
    const verified = createVerify('RSA-SHA256')
      .update(`${header}.${claims}`)
      .verify(publicKey, Buffer.from(signature, 'base64url'))
    expect(verified).toBe(true)
  })

  it('reuses the token until shortly before it expires', async () => {
    let now = NOW
    let issued = 0
    const { auth, http } = account(
      () => tokenResponse(`token-${++issued}`),
      () => now,
    )
    expect(await auth.getAccessToken()).toBe('token-1')
    now = NOW + 58 * MINUTE
    expect(await auth.getAccessToken()).toBe('token-1')
    now = NOW + 59 * MINUTE + 1
    expect(await auth.getAccessToken()).toBe('token-2')
    expect(http.calls).toHaveLength(2)
  })

  it('requests a new token after invalidate() and shares concurrent requests', async () => {
    let issued = 0
    const { auth, http } = account(() => tokenResponse(`token-${++issued}`))
    expect(await Promise.all([auth.getAccessToken(), auth.getAccessToken()])).toEqual([
      'token-1',
      'token-1',
    ])
    auth.invalidate()
    expect(await auth.getAccessToken()).toBe('token-2')
    expect(http.calls).toHaveLength(2)
  })

  it('accepts a key with escaped line breaks, as stored in environment variables', async () => {
    const http = fakeFetch(() => tokenResponse())
    const auth = new ServiceAccountTokenSource({
      clientEmail: 'reader@project.iam.example.test',
      privateKey: privateKey.replace(/\n/g, '\\n'),
      fetch: http.fetch,
      now: () => NOW,
    })
    expect(await auth.getAccessToken()).toBe('token-1')
  })

  it('rejects an unusable key when it is constructed', () => {
    expect(
      () =>
        new ServiceAccountTokenSource({
          clientEmail: 'reader@project.iam.example.test',
          privateKey: 'not a key',
          fetch: hangingFetch,
          now: () => NOW,
        }),
    ).toThrow()
  })

  it('fails with an auth error if the token endpoint refuses or answers nonsense', async () => {
    const refused = account(() => response(400, '{"error":"invalid_grant","secret":"detail"}'))
    const error = await failure(refused.auth.getAccessToken())
    expect(error).toMatchObject({ kind: 'auth' })
    expect((error as Error).message).not.toContain('detail')

    const nonsense = account(() => response(200, '<html>'))
    expect(await failure(nonsense.auth.getAccessToken())).toMatchObject({ kind: 'auth' })

    const slow = new ServiceAccountTokenSource({
      clientEmail: 'reader@project.iam.example.test',
      privateKey,
      fetch: hangingFetch,
      now: () => NOW,
      timeoutMs: 20,
    })
    expect(await failure(slow.getAccessToken())).toMatchObject({ kind: 'timeout' })
  })
})

describe('GoogleCalendarProvider', () => {
  it('lists single events in the range, read-only, and follows the pagination', async () => {
    const { google, http } = provider(pages)
    const feed = await google.getFeed(googleSource(), range)

    expect(http.calls).toHaveLength(2)
    for (const call of http.calls) {
      expect(call.method).toBe('GET')
      expect(call.body).toBeUndefined()
      expect(call.headers.authorization).toBe('Bearer static-token')
      expect(call.url.startsWith(`${EVENTS_URL}?`)).toBe(true)
    }
    const first = new URL(http.calls[0]!.url).searchParams
    expect(first.get('singleEvents')).toBe('true')
    expect(first.get('timeMin')).toBe(new Date(range.start).toISOString())
    expect(first.get('timeMax')).toBe(new Date(range.end).toISOString())
    expect(first.has('pageToken')).toBe(false)
    expect(new URL(http.calls[1]!.url).searchParams.get('pageToken')).toBe('page-2-token')

    expect(feed.ok).toBe(true)
    expect(feed.fetchedAt).toBe(NOW)
    // Occupancy feed: cancelled and working-location entries are left out, the rest blocks.
    expect(feed.events.map(local)).toEqual([
      '2026-12-09 09:00–10:00',
      '2026-12-09 11:00–12:00', // marked as «free»
      '2026-12-09 13:00–14:00', // tentative, 12:00Z
      '2026-12-10 00:00 – 2026-12-11 00:00', // all-day
      '2026-12-11 15:00–16:30',
      '2026-12-12 10:00–11:00', // invitation declined by the calendar owner: blocks by default
      '2026-12-12 14:00–15:00',
    ])
    expect(first.get('fields')).toContain('attendees(self,responseStatus)')
    // Titles, descriptions and names of attendees are never requested.
    expect(first.get('fields')).not.toMatch(/summary|description|email|displayName/)
  })

  it('can ignore invitations the calendar owner declined', async () => {
    const { google } = provider(pages)
    const options = { tentative: null, allDay: null, freeMarked: null, declined: false }
    const feed = await google.getFeed(googleSource({ role: 'own_blocked', options }), range)
    const saturday = feed.events.map(local).filter((e) => e.startsWith('2026-12-12'))
    // Only the invitation declined by someone else is left.
    expect(saturday).toEqual(['2026-12-12 14:00–15:00'])
  })

  it('treats «free», tentative and all-day events like the iCal provider', async () => {
    const { google } = provider(pages)
    const feed = await google.getFeed(googleSource({ role: 'own_availability' }), range)
    expect(feed.events.map(local)).toEqual([
      '2026-12-09 09:00–10:00',
      '2026-12-11 15:00–16:30',
      '2026-12-12 14:00–15:00', // the declined invitation at 10:00 offers no time
    ])
  })

  it('returns an empty feed for a calendar without events', async () => {
    const { google } = provider(() => response(200, '{"kind":"calendar#events"}'))
    expect(await google.getFeed(googleSource(), range)).toEqual({
      ok: true,
      fetchedAt: NOW,
      events: [],
    })
  })

  it('fails on 401 and drops the cached token', async () => {
    const { google, auth } = provider(() => response(401, '{}'))
    const error = await failure(google.getFeed(googleSource(), range))
    expect(error).toBeInstanceOf(CalendarFetchError)
    expect(error).toMatchObject({ kind: 'auth', status: 401 })
    expect(auth.invalidated).toBe(1)
  })

  it.each([403, 404, 429, 500, 503])('fails on HTTP %i', async (status) => {
    const { google, auth } = provider(() => response(status, '{"error":{"message":"private"}}'))
    const error = await failure(google.getFeed(googleSource(), range))
    expect(error).toMatchObject({ kind: 'http', status })
    expect((error as Error).message).not.toContain(CALENDAR_ID)
    expect((error as Error).message).not.toContain('private')
    expect(auth.invalidated).toBe(0)
  })

  it('fails if a later page fails instead of returning half of the events', async () => {
    const { google } = provider((call) =>
      new URL(call.url).searchParams.has('pageToken') ? response(500) : pages(call),
    )
    expect(await failure(google.getFeed(googleSource(), range))).toMatchObject({ kind: 'http' })
  })

  it('fails on a timeout', async () => {
    const google = new GoogleCalendarProvider({
      fetch: hangingFetch,
      now: () => NOW,
      auth: new StaticToken(),
      timezone: TZ,
      timeoutMs: 20,
    })
    expect(await failure(google.getFeed(googleSource(), range))).toMatchObject({ kind: 'timeout' })
  })

  it('fails on a body that is not the expected JSON or has events without times', async () => {
    const html = provider(() => response(200, '<html>'))
    expect(await failure(html.google.getFeed(googleSource(), range))).toMatchObject({
      kind: 'parse',
    })
    const noTimes = provider(() => response(200, '{"items":[{"status":"confirmed"}]}'))
    expect(await failure(noTimes.google.getFeed(googleSource(), range))).toMatchObject({
      kind: 'parse',
    })
  })

  it('fails instead of truncating when the pagination does not end', async () => {
    const { google, http } = provider(() => response(200, '{"nextPageToken":"again","items":[]}'))
    expect(await failure(google.getFeed(googleSource(), range))).toMatchObject({ kind: 'parse' })
    expect(http.calls.length).toBeLessThanOrEqual(20)
  })

  it('fails if no token can be obtained, without calling the calendar API', async () => {
    const auth: AccessTokenSource = {
      getAccessToken: async () => {
        throw new CalendarFetchError('auth', 'token request failed (HTTP 400)')
      },
      invalidate: () => undefined,
    }
    const http = fakeFetch(pages)
    const google = new GoogleCalendarProvider({
      fetch: http.fetch,
      now: () => NOW,
      auth,
      timezone: TZ,
    })
    expect(await failure(google.getFeed(googleSource(), range))).toMatchObject({ kind: 'auth' })
    expect(http.calls).toEqual([])
  })

  it('works end to end with the service-account flow', async () => {
    const http = fakeFetch((call) =>
      call.url === GOOGLE_TOKEN_URL ? tokenResponse() : pages(call),
    )
    const options = { fetch: http.fetch, now: () => NOW + HOUR }
    const google = new GoogleCalendarProvider({
      ...options,
      timezone: TZ,
      auth: new ServiceAccountTokenSource({
        ...options,
        clientEmail: 'reader@project.iam.example.test',
        privateKey,
      }),
    })
    const feed = await google.getFeed(googleSource(), range)
    expect(feed.events).toHaveLength(7)
    expect(http.calls.map((c) => c.method)).toEqual(['POST', 'GET', 'GET'])
    expect(http.calls[1]?.headers.authorization).toBe('Bearer token-1')
  })
})
