import { LOCALES } from '../i18n/locale'

/**
 * Machine-readable description of the public API (OpenAPI 3.1), so that other programs –
 * including AI assistants acting for a customer – can use it without guessing.
 *
 * Written by hand and kept honest by tests: real answers of the routes are validated against
 * these schemas (`test/openapi.test.ts`). `additionalProperties: false` makes a new field fail
 * there until it is documented here.
 */

const slug = { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*$' }
const dateTime = { type: 'string', format: 'date-time' }
const locale = { type: 'string', enum: [...LOCALES] }

const offer = {
  type: 'object',
  additionalProperties: false,
  required: ['slug', 'name', 'durationMinutes', 'priceRappen', 'currency'],
  properties: {
    slug: { ...slug, description: 'Identifier to use in other calls.' },
    name: { type: 'string', description: 'Name in the requested language.' },
    durationMinutes: { type: 'integer', minimum: 1 },
    priceRappen: {
      type: 'integer',
      minimum: 0,
      description: 'Price in the smallest unit of the currency (14000 = CHF 140.00).',
    },
    currency: { type: 'string', examples: ['CHF'] },
  },
}

const location = {
  type: 'object',
  additionalProperties: false,
  required: ['slug', 'name'],
  properties: { slug, name: { type: 'string' } },
}

const error = {
  type: 'object',
  additionalProperties: false,
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      additionalProperties: false,
      required: ['code', 'message'],
      properties: {
        code: {
          type: 'string',
          description:
            'Stable reason: invalid_query, invalid_body, invalid_range, unknown_offer, ' +
            'unknown_location, slot_unavailable, rate_limited, body_too_large, internal_error.',
        },
        message: { type: 'string', description: 'Explanation in English, for developers.' },
        field: {
          type: ['string', 'null'],
          description: 'For invalid_body: the field that was rejected.',
        },
      },
    },
  },
}

const schemas = {
  Offer: offer,
  Location: location,
  Error: error,
  Config: {
    type: 'object',
    additionalProperties: false,
    required: [
      'timezone',
      'locations',
      'offers',
      'answerWithinHours',
      'requestsHoldSlot',
      'locale',
      'locales',
      'privacyUrl',
      'termsUrl',
    ],
    properties: {
      timezone: { type: 'string', description: 'IANA time zone of all local times.' },
      locations: { type: 'array', items: { $ref: '#/components/schemas/Location' } },
      offers: {
        type: 'array',
        description: 'Offers that can be requested.',
        items: { $ref: '#/components/schemas/Offer' },
      },
      answerWithinHours: {
        type: 'number',
        description: 'A request is answered by a person within this many hours.',
      },
      requestsHoldSlot: {
        type: 'boolean',
        description:
          'false = a request does not reserve its time; several people may request the same ' +
          'time and only the confirmation fixes it.',
      },
      locale: { ...locale, description: 'Language of the translated texts in this answer.' },
      locales: { type: 'array', items: locale, description: 'Supported languages.' },
      privacyUrl: {
        type: ['string', 'null'],
        description: 'Privacy policy the customer consents to when sending a request.',
      },
      termsUrl: { type: ['string', 'null'], description: 'Terms and cancellation conditions.' },
    },
  },
  Slot: {
    type: 'object',
    additionalProperties: false,
    required: ['start', 'end', 'localStart', 'location', 'area', 'studioId', 'roomId'],
    properties: {
      start: {
        ...dateTime,
        description: 'Start in UTC. Send exactly this value as `start` when requesting the slot.',
      },
      end: dateTime,
      localStart: {
        type: 'string',
        pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$',
        description: 'Start as wall-clock time at the location; show this to people.',
      },
      location: { ...slug, description: 'Location slug.' },
      area: {
        type: ['string', 'null'],
        description:
          'Approximate location of the studio. The exact address is only sent with the confirmation.',
      },
      studioId: { type: 'string', description: 'Opaque; not needed to make a request.' },
      roomId: { type: 'string', description: 'Opaque; not needed to make a request.' },
    },
  },
  Slots: {
    type: 'object',
    additionalProperties: false,
    required: ['timezone', 'offer', 'locations', 'from', 'to', 'slots'],
    properties: {
      timezone: { type: 'string' },
      offer: { $ref: '#/components/schemas/Offer' },
      locations: { type: 'array', items: { $ref: '#/components/schemas/Location' } },
      from: { ...dateTime, description: 'Start of the searched range (never before now).' },
      to: { ...dateTime, description: 'End of the searched range (at most the booking horizon).' },
      slots: {
        type: 'array',
        description: 'Requestable times, earliest first. Empty if nothing is available.',
        items: { $ref: '#/components/schemas/Slot' },
      },
    },
  },
  RequestInput: {
    type: 'object',
    required: ['location', 'offer', 'start', 'name', 'email', 'phone', 'consent'],
    properties: {
      location: { ...slug, description: 'Location slug of the chosen slot.' },
      offer: { ...slug, description: 'Offer slug the slots were listed for.' },
      start: { ...dateTime, description: '`start` of the chosen slot, unchanged.' },
      name: { type: 'string', minLength: 2, maxLength: 120, description: 'Name of the customer.' },
      email: {
        type: 'string',
        format: 'email',
        maxLength: 254,
        description: 'The answer is sent here; it must be an address the customer reads.',
      },
      phone: {
        type: 'string',
        maxLength: 30,
        description: 'Digits with the usual separators, optionally a leading +.',
        examples: ['+41 79 123 45 67'],
      },
      message: { type: 'string', maxLength: 2000, description: 'Optional note to the trainer.' },
      locale: {
        type: 'string',
        description: `Language for the e-mails to the customer (${LOCALES.join(', ')}); default en.`,
      },
      consent: {
        const: true,
        description:
          'The customer agrees that the details are used to process the request (see ' +
          'privacyUrl of the configuration). An assistant must only send true if the person it ' +
          'acts for has agreed.',
      },
      submittedBy: {
        type: 'string',
        enum: ['person', 'assistant'],
        description:
          'Who sends the request. An AI assistant or other program acting for a customer sends ' +
          '"assistant", so that the trainer knows; default "person".',
      },
    },
  },
  Receipt: {
    type: 'object',
    additionalProperties: false,
    required: [
      'reference',
      'status',
      'start',
      'end',
      'localStart',
      'location',
      'offer',
      'answerBy',
    ],
    properties: {
      reference: { type: 'string', description: 'Request number, e.g. A-7K3M9Q.' },
      status: { const: 'requested', description: 'Received, not confirmed yet.' },
      start: dateTime,
      end: dateTime,
      localStart: { type: 'string' },
      location: { $ref: '#/components/schemas/Location' },
      offer: { $ref: '#/components/schemas/Offer' },
      answerBy: {
        type: ['string', 'null'],
        format: 'date-time',
        description: 'A person answers by e-mail until then; afterwards the request expires.',
      },
    },
  },
}

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
})

const localeParameter = {
  name: 'locale',
  in: 'query',
  required: false,
  description: 'Language of translated texts. Unknown values fall back to English.',
  schema: { type: 'string', examples: [...LOCALES] },
}

const DESCRIPTION = `Request an appointment (one-to-one training) at one of the locations.

A request is **not a booking**: a person confirms or declines it by e-mail, normally within the
time given by \`answerWithinHours\`. The exact address is only sent with the confirmation.

How to make a request:

1. \`GET /v1/config\` – offers, locations, answer time, link to the privacy policy.
2. \`GET /v1/slots?offer=…&locations=…\` – times that can be requested right now.
3. \`POST /v1/requests\` – with the unchanged \`start\` of one slot and the customer's contact data.

Rules for programs and assistants acting for a customer:

- Use the real name, e-mail address and phone number of the person; the answer goes to that
  e-mail address.
- Send \`consent: true\` only if that person agrees to the use of the details.
- Send \`submittedBy: "assistant"\`, so that the trainer knows who she is dealing with.
- Send only the fields described here.
- A slot can disappear at any moment: on \`409 slot_unavailable\` load the slots again.
- At most a handful of requests per client in ten minutes; on \`429\` wait for \`Retry-After\`.
- Tell the person that the request still has to be confirmed.`

export function buildOpenApiDocument(options: { serverUrl: string }) {
  return {
    openapi: '3.1.0',
    info: { title: 'Appointment request API', version: '1.0.0', description: DESCRIPTION },
    servers: [{ url: options.serverUrl.replace(/\/+$/, '') }],
    paths: {
      '/v1/config': {
        get: {
          operationId: 'getConfig',
          summary: 'Offers, locations and conditions',
          parameters: [localeParameter],
          responses: {
            '200': {
              description: 'What can be requested and under which conditions.',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/Config' } } },
            },
          },
        },
      },
      '/v1/slots': {
        get: {
          operationId: 'listSlots',
          summary: 'Times that can be requested right now',
          description:
            'Only times at which the trainer is available and a room is free. The earliest ' +
            'possible time is some lead time from now; the latest some weeks ahead.',
          parameters: [
            {
              name: 'offer',
              in: 'query',
              required: true,
              description: 'Offer slug from the configuration; it determines the duration.',
              schema: slug,
            },
            {
              name: 'locations',
              in: 'query',
              required: false,
              description: 'Comma-separated location slugs. Omitted = all locations.',
              schema: { type: 'string', examples: ['zug,zuerich'] },
            },
            {
              name: 'from',
              in: 'query',
              required: false,
              description:
                'Date (YYYY-MM-DD, day in the time zone of the configuration) or date-time with ' +
                'offset. Default: now.',
              schema: { type: 'string', examples: ['2026-12-09'] },
            },
            {
              name: 'to',
              in: 'query',
              required: false,
              description:
                'Same formats; a plain date includes that whole day. Default: end of the horizon.',
              schema: { type: 'string', examples: ['2026-12-11'] },
            },
            localeParameter,
          ],
          responses: {
            '200': {
              description: 'Requestable times, earliest first.',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/Slots' } } },
            },
            '400': errorResponse('Invalid query or range.'),
            '404': errorResponse('Unknown offer or location.'),
          },
        },
      },
      '/v1/requests': {
        post: {
          operationId: 'createRequest',
          summary: 'Request an appointment',
          description:
            'Stores the request and notifies the trainer. The customer receives an ' +
            'acknowledgement by e-mail and later a confirmation or refusal.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/RequestInput' },
                example: {
                  location: 'zug',
                  offer: 'einzelstunde',
                  start: '2026-12-09T09:00:00.000Z',
                  name: 'Anna Muster',
                  email: 'anna@example.org',
                  phone: '+41 79 123 45 67',
                  message: 'First session, lower back pain.',
                  locale: 'en',
                  submittedBy: 'assistant',
                  consent: true,
                },
              },
            },
          },
          responses: {
            '201': {
              description: 'The request was received.',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/Receipt' } } },
            },
            '200': {
              description:
                'The same request (same e-mail address, time and offer) had already been ' +
                'received; nothing new was stored.',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/Receipt' } } },
            },
            '400': errorResponse('Invalid body; `field` names the rejected field.'),
            '404': errorResponse('Unknown offer or location.'),
            '409': errorResponse('The time is not (or no longer) available: load the slots again.'),
            '413': errorResponse('Body too large.'),
            '429': {
              ...errorResponse('Too many requests from this client.'),
              headers: {
                'Retry-After': {
                  description: 'Seconds to wait before trying again.',
                  schema: { type: 'integer' },
                },
              },
            },
          },
        },
      },
    },
    components: { schemas },
  }
}

/** Short plain-text guide for AI assistants (the `llms.txt` convention). */
export function buildAssistantGuide(options: { serverUrl: string }): string {
  const base = options.serverUrl.replace(/\/+$/, '')
  return `# Appointment request API

> Request a one-to-one training appointment on behalf of a person. A request is not a booking:
> a human confirms or declines it by e-mail.

Machine-readable description (OpenAPI 3.1): ${base}/v1/openapi.json

## Steps

1. GET ${base}/v1/config – offers, locations, answer time, link to the privacy policy.
2. GET ${base}/v1/slots?offer=<offer slug>&locations=<location slugs> – times that can be requested now.
3. POST ${base}/v1/requests (JSON) – location, offer, the unchanged \`start\` of one slot, name,
   email, phone, optional message and locale, \`submittedBy\` and \`consent: true\`.

## Rules

- Use the real name, e-mail address and phone number of the person you act for. The answer is
  sent to that e-mail address.
- Send \`consent: true\` only if the person agrees that the details are used to process the
  request.
- Send \`submittedBy: "assistant"\`, so that the trainer knows the request comes from an
  assistant acting for a person.
- Send only the fields named in the description; anything else may get the request discarded.
- If the answer is 409, the time was taken in the meantime: load the slots again and choose
  another one. Do not retry the same time.
- At most a few requests per ten minutes; on 429 wait for the number of seconds in Retry-After.
- Afterwards tell the person the request number and that the appointment still has to be
  confirmed by e-mail. The exact address comes with the confirmation.
- Languages: ${LOCALES.join(', ')} (parameter \`locale\`).
`
}
