import Ajv2020 from 'ajv/dist/2020'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app'
import { buildOpenApiDocument } from '../src/routes/openapi'
import { requestBodySchema } from '../src/routes/requests.schema'
import { LINK_SECRET, MAIL_SETTINGS, requestDeps } from './requests.fixtures'

const document = buildOpenApiDocument({ serverUrl: 'https://api.example.test/' })

// Formats are annotations here; the shapes are what must match.
const ajv = new Ajv2020({ strict: false, validateFormats: false })
ajv.addSchema(document, 'api')

function check(schema: string, value: unknown): string[] {
  const validate = ajv.getSchema(`api#/components/schemas/${schema}`)
  if (!validate) throw new Error(`Unknown schema ${schema}`)
  validate(value)
  return (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`)
}

function setup() {
  const context = requestDeps()
  const app = createApp({
    ...context.deps,
    tenantSlug: 'default',
    corsOrigins: [],
    mail: MAIL_SETTINGS,
    linkSecret: LINK_SECRET,
    rateLimit: { limit: 3, windowMs: 600_000 },
  })
  const post = (body: unknown) =>
    app.request('/v1/requests', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  return { ...context, app, post }
}

const example = document.paths['/v1/requests'].post.requestBody.content['application/json'].example

describe('GET /v1/openapi.json', () => {
  it('serves an OpenAPI 3.1 document for the three public calls', async () => {
    const { app } = setup()
    const response = await app.request('/v1/openapi.json')
    expect(response.status).toBe(200)
    const served = (await response.json()) as typeof document
    expect(served.openapi).toBe('3.1.0')
    expect(served.servers).toEqual([{ url: 'https://api.example.test' }])
    expect(Object.keys(served.paths)).toEqual(['/v1/config', '/v1/slots', '/v1/requests'])
    expect(
      [
        served.paths['/v1/config'].get,
        served.paths['/v1/slots'].get,
        served.paths['/v1/requests'].post,
      ].map((operation) => operation.operationId),
    ).toEqual(['getConfig', 'listSlots', 'createRequest'])
  })

  it('never mentions the operator pages or anything internal', () => {
    const text = JSON.stringify(document)
    expect(text).not.toContain('/a/')
    expect(text).not.toMatch(/token|tenant|address"/i)
  })

  it('resolves every reference', () => {
    const references = JSON.stringify(document).match(/#\/components\/schemas\/\w+/g) ?? []
    expect(references.length).toBeGreaterThan(5)
    for (const reference of references) {
      expect(Object.keys(document.components.schemas)).toContain(reference.split('/').pop())
    }
  })
})

describe('the description matches what the API really does', () => {
  it('GET /v1/config', async () => {
    const { app } = setup()
    for (const query of ['', '?locale=de']) {
      expect(check('Config', await (await app.request(`/v1/config${query}`)).json())).toEqual([])
    }
  })

  it('GET /v1/slots', async () => {
    const { app } = setup()
    const body = (await (
      await app.request('/v1/slots?offer=einzelstunde&locations=zug,zuerich')
    ).json()) as { slots: unknown[] }
    expect(body.slots.length).toBeGreaterThan(0)
    expect(check('Slots', body)).toEqual([])
    const empty = await (await app.request('/v1/slots?offer=einzelstunde&to=2026-12-07')).json()
    expect(check('Slots', empty)).toEqual([])
  })

  it('POST /v1/requests: the documented example is accepted and answered as documented', async () => {
    const { post } = setup()
    expect(check('RequestInput', example)).toEqual([])
    expect(requestBodySchema.safeParse(example).success).toBe(true)

    const created = await post(example)
    expect(created.status).toBe(201)
    expect(check('Receipt', await created.json())).toEqual([])
    const again = await post(example)
    expect(again.status).toBe(200)
    expect(check('Receipt', await again.json())).toEqual([])
  })

  it('documents the same required fields as the validation', () => {
    const required = document.components.schemas.RequestInput.required
    for (const field of required) {
      const without = { ...example, [field]: undefined }
      expect(requestBodySchema.safeParse(without).success, field).toBe(false)
    }
    for (const field of Object.keys(example)) {
      expect(Object.keys(document.components.schemas.RequestInput.properties)).toContain(field)
    }
  })

  it('errors: 400, 404, 409 and 429 with Retry-After', async () => {
    const { app, post } = setup()
    const statuses: number[] = []
    for (const response of [
      await app.request('/v1/slots'),
      await app.request('/v1/slots?offer=nope'),
      await post({ ...example, email: 'nope' }),
      await post({ ...example, start: '2026-12-09T03:00:00.000Z' }),
      await post({ ...example, offer: 'nope' }),
      await post(example),
    ]) {
      statuses.push(response.status)
      expect(check('Error', await response.json())).toEqual([])
      if (response.status === 429) {
        expect(Number(response.headers.get('retry-after'))).toBe(600)
      }
    }
    expect(statuses).toEqual([400, 404, 400, 409, 404, 429])
  })
})

describe('spam protection stays undisclosed', () => {
  it('neither description tells how the spam trap works', async () => {
    const { app } = setup()
    const guide = await (await app.request('/llms.txt')).text()
    for (const text of [JSON.stringify(document), guide]) {
      expect(text).not.toMatch(/website|honeypot|spam|trap|silently/i)
    }
  })
})

describe('GET /llms.txt', () => {
  it('explains to an assistant how to make a request and what to respect', async () => {
    const { app } = setup()
    const response = await app.request('/llms.txt')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/plain')
    const text = await response.text()
    for (const expected of [
      'https://api.example.test/v1/openapi.json',
      'GET https://api.example.test/v1/config',
      'POST https://api.example.test/v1/requests',
      'A request is not a booking',
      'consent: true',
      'submittedBy: "assistant"',
      'Retry-After',
    ]) {
      expect(text).toContain(expected)
    }
  })
})
