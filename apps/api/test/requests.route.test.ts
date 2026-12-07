import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app'
import type { AppOptions } from '../src/app'
import { LINK_SECRET, MAIL_SETTINGS, requestDeps } from './requests.fixtures'

const validBody = {
  location: 'zug',
  offer: 'einzelstunde',
  start: '2026-12-09T10:00:00+01:00',
  name: 'Anna Muster',
  email: 'anna@example.test',
  phone: '+41 79 000 00 00',
  message: 'Ich freue mich.',
  consent: true,
}

function setup(options: Partial<AppOptions> = {}) {
  const context = requestDeps()
  const app = createApp({
    ...context.deps,
    mail: MAIL_SETTINGS,
    linkSecret: LINK_SECRET,
    tenantSlug: 'default',
    corsOrigins: ['https://example.test'],
    ...options,
  })
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    app.request('/v1/requests', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  return { ...context, app, post }
}

describe('POST /v1/requests', () => {
  it('stores the request and answers 201 with reference and answer deadline', async () => {
    const { post, requests } = setup()
    const response = await post(validBody)
    expect(response.status).toBe(201)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({
      reference: 'A-TEST1',
      status: 'requested',
      start: '2026-12-09T09:00:00.000Z',
      end: '2026-12-09T10:00:00.000Z',
      localStart: '2026-12-09T10:00',
      location: { slug: 'zug', name: 'Zug' },
      offer: {
        slug: 'einzelstunde',
        name: 'Private session',
        durationMinutes: 60,
        priceRappen: 14_000,
        currency: 'CHF',
      },
      answerBy: '2026-12-08T07:00:00.000Z',
    })
    expect(requests.requests).toHaveLength(1)
    expect(requests.requests[0]).toMatchObject({
      customerName: 'Anna Muster',
      message: 'Ich freue mich.',
      status: 'requested',
      locale: 'en',
    })
  })

  it('stores who sent the request and rejects unknown values', async () => {
    const { post, requests } = setup()
    expect((await post({ ...validBody, submittedBy: 'assistant' })).status).toBe(201)
    expect(requests.requests[0]?.submittedBy).toBe('assistant')
    expect((await post({ ...validBody, email: 'b@example.test' })).status).toBe(201)
    expect(requests.requests[1]?.submittedBy).toBe('person')
    const invalid = await post({ ...validBody, email: 'c@example.test', submittedBy: 'robot' })
    expect(invalid.status).toBe(400)
  })

  it('stores the language of the form and answers in it', async () => {
    const { post, requests } = setup()
    const response = await post({ ...validBody, locale: 'de-CH' })
    expect(((await response.json()) as { offer: { name: string } }).offer.name).toBe('Einzelstunde')
    expect(requests.requests[0]?.locale).toBe('de')

    await post({ ...validBody, email: 'b@example.test', locale: 'xx' })
    expect(requests.requests[1]?.locale).toBe('en')
  })

  it('accepts the start exactly as GET /v1/slots returns it', async () => {
    const { app, post } = setup()
    const slots = (await (
      await app.request('/v1/slots?locations=zug&offer=einzelstunde')
    ).json()) as { slots: { start: string }[] }
    const response = await post({ ...validBody, start: slots.slots[0]!.start })
    expect(response.status).toBe(201)
  })

  it('trims input and treats the message as optional', async () => {
    const { post, requests } = setup()
    const response = await post({
      ...validBody,
      message: undefined,
      name: '  Anna Muster ',
      email: ' anna@example.test ',
    })
    expect(response.status).toBe(201)
    expect(requests.requests[0]).toMatchObject({
      customerName: 'Anna Muster',
      customerEmail: 'anna@example.test',
      message: null,
    })
  })

  it('answers 200 without a second entry on a double submission', async () => {
    const { post, requests } = setup()
    const first = await post(validBody)
    const second = await post(validBody)
    expect(second.status).toBe(200)
    expect(await second.json()).toEqual(await first.json())
    expect(requests.requests).toHaveLength(1)
  })

  it.each([
    ['missing consent', { consent: undefined }, 'consent'],
    ['consent not given', { consent: false }, 'consent'],
    ['missing name', { name: ' ' }, 'name'],
    ['invalid e-mail', { email: 'anna@' }, 'email'],
    ['invalid phone', { phone: 'call me' }, 'phone'],
    ['line break in the name', { name: 'Anna\nBcc: x@example.test' }, 'name'],
    ['start without offset', { start: '2026-12-09T10:00:00' }, 'start'],
    ['start as plain date', { start: '2026-12-09' }, 'start'],
    ['start that is no date', { start: '2026-13-40T10:00:00+01:00' }, 'start'],
    ['invalid location', { location: 'Zug!' }, 'location'],
    ['message too long', { message: 'x'.repeat(2001) }, 'message'],
  ])('answers 400 for %s', async (_name, overrides, field) => {
    const { post, requests } = setup()
    const response = await post({ ...validBody, ...overrides })
    expect(response.status).toBe(400)
    const body = (await response.json()) as { error: { code: string; field: string } }
    expect(body.error.code).toBe('invalid_body')
    expect(body.error.field).toBe(field)
    expect(requests.requests).toEqual([])
  })

  it('answers 400 for a body that is not JSON and 413 for an oversized body', async () => {
    const { post } = setup()
    expect((await post('name=Anna')).status).toBe(400)
    const huge = await post({ ...validBody, message: 'x'.repeat(20_000) })
    expect(huge.status).toBe(413)
  })

  it('answers 409 if the slot is not available (any more)', async () => {
    const { post, requests } = setup()
    const response = await post({ ...validBody, start: '2026-12-09T13:00:00+01:00' })
    expect(response.status).toBe(409)
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
      'slot_unavailable',
    )
    expect(requests.requests).toEqual([])
  })

  it('answers 404 for an unknown offer or location', async () => {
    const { post } = setup()
    expect((await post({ ...validBody, offer: 'nope' })).status).toBe(404)
    expect((await post({ ...validBody, location: 'basel' })).status).toBe(404)
  })

  it('pretends success but stores nothing if the honeypot is filled in', async () => {
    const { post, requests } = setup()
    const response = await post({ ...validBody, website: 'https://spam.example.test' })
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ status: 'requested' })
    expect(requests.requests).toEqual([])
  })

  it('limits the number of requests per client', async () => {
    const { post, clock } = setup({
      rateLimit: { limit: 2, windowMs: 60_000 },
      clientKey: (c) => c.req.header('x-test-client') ?? 'unknown',
    })
    const from = (client: string) => post({ ...validBody, name: 'A' }, { 'x-test-client': client })
    expect((await from('a')).status).toBe(400)
    expect((await from('a')).status).toBe(400)
    const limited = await from('a')
    expect(limited.status).toBe(429)
    expect(((await limited.json()) as { error: { code: string } }).error.code).toBe('rate_limited')
    // Other clients are not affected, and the window ends.
    expect((await from('b')).status).toBe(400)
    clock.now += 60_000
    expect((await from('a')).status).toBe(400)
  })

  it('never exposes the studio, its address or internal IDs', async () => {
    const { post } = setup()
    const text = await (await post(validBody)).text()
    for (const secret of ['mojo', 'request-1', 'tenant-1', 'loc-zug', 'Bahnhof']) {
      expect(text).not.toContain(secret)
    }
  })

  it('allows the website to post from the browser (CORS), other origins not', async () => {
    const { app } = setup()
    const preflight = (origin: string) =>
      app.request('/v1/requests', {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type',
        },
      })
    const allowed = await preflight('https://example.test')
    expect(allowed.headers.get('access-control-allow-origin')).toBe('https://example.test')
    expect(allowed.headers.get('access-control-allow-methods')).toContain('POST')
    expect(
      (await preflight('https://evil.test')).headers.get('access-control-allow-origin'),
    ).toBeNull()
  })
})
