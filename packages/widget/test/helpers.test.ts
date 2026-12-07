import { describe, expect, it } from 'vitest'
import { createApi } from '../src/api'
import type { FetchLike, Slot } from '../src/api'
import {
  formatDay,
  formatDeadline,
  formatPrice,
  formatSlot,
  formatTime,
  groupByDay,
} from '../src/format'
import { DEFAULT_LOCALE, LOCALES, MESSAGES, resolveLocale } from '../src/messages'
import { validateContact } from '../src/validation'

const slot = (localStart: string, location = 'zug'): Slot => ({
  start: `${localStart}:00.000Z`,
  end: `${localStart}:00.000Z`,
  localStart,
  location,
  area: null,
})

describe('formatting', () => {
  const { en, de } = MESSAGES

  it('writes days and times from the wall-clock time the API delivers', () => {
    expect(formatDay('2026-12-09', en)).toBe('Wednesday, 9 December')
    expect(formatDay('2026-12-09', de)).toBe('Mittwoch, 9. Dezember')
    expect(formatTime('2026-12-09T09:30')).toBe('09:30')
    expect(formatSlot('2026-12-09T09:30', en)).toBe('Wednesday, 9 December, 09:30')
    expect(formatSlot('2026-12-09T09:30', de)).toBe('Mittwoch, 9. Dezember, 09:30 Uhr')
    // The day never shifts, whatever the time zone of the browser.
    expect(formatDay('2027-03-28', de)).toBe('Sonntag, 28. März')
    expect(formatDay('2026-01-01', en)).toBe('Thursday, 1 January')
  })

  it('writes prices without needless decimals', () => {
    expect(formatPrice(14_000, 'CHF')).toBe('CHF 140')
    expect(formatPrice(18_050, 'CHF')).toBe('CHF 180.50')
  })

  it('writes the answer deadline in the time zone of the studio', () => {
    expect(formatDeadline('2026-12-08T07:00:00.000Z', 'Europe/Zurich', de)).toBe(
      'Dienstag, 8. Dezember, 08:00 Uhr',
    )
    expect(formatDeadline('2026-07-01T07:00:00.000Z', 'Europe/Zurich', en)).toBe(
      'Wednesday, 1 July, 09:00',
    )
  })

  it('groups slots by day and keeps their order', () => {
    const days = groupByDay([
      slot('2026-12-09T09:00'),
      slot('2026-12-09T09:00', 'zuerich'),
      slot('2026-12-09T10:00'),
      slot('2026-12-10T08:00'),
    ])
    expect(days.map((d) => [d.date, d.slots.length])).toEqual([
      ['2026-12-09', 3],
      ['2026-12-10', 1],
    ])
    expect(groupByDay([])).toEqual([])
  })
})

describe('languages', () => {
  it('resolves regional tags and falls back to English', () => {
    expect(resolveLocale('de')).toBe('de')
    expect(resolveLocale('de-CH')).toBe('de')
    expect(resolveLocale('DE_ch')).toBe('de')
    expect(resolveLocale('en-US')).toBe('en')
    expect(resolveLocale('fr')).toBe('en')
    expect(resolveLocale(undefined)).toBe('en')
    expect(DEFAULT_LOCALE).toBe('en')
  })

  it('has every text in every language', () => {
    const shape = (value: unknown): unknown =>
      typeof value === 'object' && value !== null
        ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shape(v)]))
        : typeof value
    for (const locale of LOCALES) expect(shape(MESSAGES[locale])).toEqual(shape(MESSAGES.en))
  })
})

describe('validateContact', () => {
  const valid = {
    name: 'Anna Muster',
    email: 'anna@example.test',
    phone: '+41 79 000 00 00',
    message: '',
    consent: true,
  }

  it('accepts complete data', () => {
    expect(validateContact(valid)).toEqual({})
    expect(validateContact({ ...valid, phone: '079 000 00 00' })).toEqual({})
  })

  it('names every problem', () => {
    expect(
      Object.keys(
        validateContact({
          name: ' ',
          email: 'anna@',
          phone: 'abc',
          message: 'x'.repeat(2001),
          consent: false,
        }),
      ),
    ).toEqual(['name', 'email', 'phone', 'message', 'consent'])
  })
})

describe('createApi', () => {
  const calls: { url: string; init: Parameters<FetchLike>[1] }[] = []
  const api = (status: number, body: unknown, fail = false) => {
    calls.length = 0
    return createApi('https://api.example.test/', async (url, init) => {
      calls.push({ url, init })
      if (fail) throw new Error('offline')
      return { ok: status >= 200 && status < 300, status, json: async () => body }
    })
  }
  const input = {
    location: 'zug',
    offer: 'einzelstunde',
    start: '2026-12-09T09:00:00.000Z',
    name: 'Anna',
    email: 'anna@example.test',
    phone: '079 000 00 00',
    message: ' ',
    website: '',
    locale: 'de' as const,
  }

  it('asks for the slots of the chosen locations and offer', async () => {
    const slots = await api(200, { slots: [slot('2026-12-09T09:00')] }).getSlots({
      locations: ['zug', 'zuerich'],
      offer: 'einzelstunde',
      locale: 'de',
    })
    expect(slots).toHaveLength(1)
    expect(calls[0]?.url).toBe(
      'https://api.example.test/v1/slots?locations=zug%2Czuerich&offer=einzelstunde&locale=de',
    )
  })

  it('throws if slots or configuration cannot be loaded', async () => {
    await expect(api(500, {}).getConfig('en')).rejects.toThrow()
    await api(200, {}).getConfig('de')
    expect(calls[0]?.url).toBe('https://api.example.test/v1/config?locale=de')
  })

  it('sends the request with consent and without an empty message', async () => {
    const result = await api(201, { reference: 'A-1' }).submitRequest(input)
    expect(result).toEqual({ ok: true, receipt: { reference: 'A-1' } })
    expect(calls[0]?.init?.method).toBe('POST')
    expect(JSON.parse(calls[0]!.init!.body!)).toEqual({
      location: 'zug',
      offer: 'einzelstunde',
      start: '2026-12-09T09:00:00.000Z',
      name: 'Anna',
      email: 'anna@example.test',
      phone: '079 000 00 00',
      consent: true,
      locale: 'de',
      website: '',
    })
  })

  it('maps the answers of the API', async () => {
    expect(await api(200, { reference: 'A-1' }).submitRequest(input)).toMatchObject({ ok: true })
    expect(await api(201, { status: 'requested' }).submitRequest(input)).toEqual({
      ok: true,
      receipt: null,
    })
    expect(await api(409, {}).submitRequest(input)).toMatchObject({ reason: 'slot_unavailable' })
    expect(await api(429, {}).submitRequest(input)).toMatchObject({ reason: 'rate_limited' })
    expect(await api(400, { error: { field: 'email' } }).submitRequest(input)).toEqual({
      ok: false,
      reason: 'invalid',
      field: 'email',
    })
    expect(await api(500, {}).submitRequest(input)).toMatchObject({ reason: 'failed' })
    expect(await api(0, {}, true).submitRequest(input)).toMatchObject({ reason: 'failed' })
  })
})
