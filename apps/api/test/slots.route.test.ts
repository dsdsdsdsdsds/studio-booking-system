import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app'
import { LINK_SECRET, MAIL_SETTINGS, requestDeps } from './requests.fixtures'

const app = () =>
  createApp({
    ...requestDeps().deps,
    mail: MAIL_SETTINGS,
    linkSecret: LINK_SECRET,
    tenantSlug: 'default',
    corsOrigins: ['https://example.test'],
  })

describe('GET /v1/slots', () => {
  it('returns the requestable slots as JSON', async () => {
    const response = await app().request(
      '/v1/slots?locations=zug,zuerich&offer=einzelstunde&from=2026-12-09&to=2026-12-09',
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = (await response.json()) as { slots: { localStart: string; location: string }[] }
    expect(body.slots).toHaveLength(10)
    expect(body.slots[0]).toMatchObject({
      localStart: '2026-12-09T09:00',
      location: 'zug',
      area: '5 minutes on foot from Zug station',
    })
    const german = (await (
      await app().request('/v1/slots?locations=zug&offer=einzelstunde&locale=de')
    ).json()) as { slots: { area: string }[] }
    expect(german.slots[0]?.area).toBe('5 Gehminuten vom Bahnhof Zug')
    expect(body.slots[9]).toMatchObject({ localStart: '2026-12-09T16:00', location: 'zuerich' })
  })

  it('answers 400 for a missing offer or an invalid range', async () => {
    const missing = await app().request('/v1/slots?locations=zug')
    expect(missing.status).toBe(400)
    const body = (await missing.json()) as { error: { code: string } }
    expect(body.error.code).toBe('invalid_query')

    const range = await app().request('/v1/slots?offer=einzelstunde&from=tomorrow')
    expect(range.status).toBe(400)
  })

  it('answers 404 for an unknown offer or location', async () => {
    expect((await app().request('/v1/slots?offer=nope')).status).toBe(404)
    expect((await app().request('/v1/slots?offer=einzelstunde&locations=basel')).status).toBe(404)
  })

  it('sets CORS headers for allowed origins only', async () => {
    const allowed = await app().request('/v1/slots?offer=einzelstunde', {
      headers: { Origin: 'https://example.test' },
    })
    expect(allowed.headers.get('access-control-allow-origin')).toBe('https://example.test')
    const other = await app().request('/v1/slots?offer=einzelstunde', {
      headers: { Origin: 'https://evil.test' },
    })
    expect(other.headers.get('access-control-allow-origin')).toBeNull()
  })
})

describe('GET /v1/config', () => {
  it('lists active locations and bookable offers for the form', async () => {
    const response = await app().request('/v1/config', {
      headers: { Origin: 'https://example.test' },
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('access-control-allow-origin')).toBe('https://example.test')
    expect(await response.json()).toEqual({
      timezone: 'Europe/Zurich',
      locations: [
        { slug: 'zug', name: 'Zug' },
        { slug: 'zuerich', name: 'Zürich' },
      ],
      offers: [
        {
          slug: 'assessment',
          name: 'Assessment',
          durationMinutes: 90,
          priceRappen: 18_000,
          currency: 'CHF',
        },
        {
          slug: 'einzelstunde',
          name: 'Private session',
          durationMinutes: 60,
          priceRappen: 14_000,
          currency: 'CHF',
        },
      ],
      answerWithinHours: 24,
      requestsHoldSlot: false,
      locale: 'en',
      locales: ['en', 'de'],
      privacyUrl: 'https://www.example.test/datenschutz',
      termsUrl: null,
    })
  })

  it('translates offer names and falls back to English for unknown languages', async () => {
    const names = async (locale: string) => {
      const body = (await (await app().request(`/v1/config?locale=${locale}`)).json()) as {
        locale: string
        offers: { name: string }[]
      }
      return [body.locale, ...body.offers.map((o) => o.name)]
    }
    expect(await names('de')).toEqual(['de', 'Assessment', 'Einzelstunde'])
    expect(await names('de-CH')).toEqual(['de', 'Assessment', 'Einzelstunde'])
    expect(await names('fr')).toEqual(['en', 'Assessment', 'Private session'])
  })

  it('never contains studios, rooms or addresses', async () => {
    const text = await (await app().request('/v1/config')).text()
    for (const secret of ['mojo', 'Mojo', 'Musterstrasse', 'tenant-1', 'portal']) {
      expect(text).not.toContain(secret)
    }
  })
})
