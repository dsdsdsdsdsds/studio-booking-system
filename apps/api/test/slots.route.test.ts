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
    expect(body.slots[0]).toMatchObject({ localStart: '2026-12-09T09:00', location: 'zug' })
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
