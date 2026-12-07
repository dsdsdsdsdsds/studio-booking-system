import { DAY, HOUR, MINUTE } from '@studio-booking/core'
import { describe, expect, it } from 'vitest'
import {
  RequestError,
  applyRetention,
  confirmRequest,
  declineRequest,
  expireRequests,
  markRequestPaid,
  submitRequest,
} from '../src/requests/service'
import type { RequestsServiceDeps } from '../src/requests/service'
import { SlotsQueryError, getSlots } from '../src/slots/service'
import { NOW, defaultFeeds, fresh, iv, tenantConfig, wed } from './fixtures'
import { anna, holdingConfig, requestDeps } from './requests.fixtures'

async function errorCode(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise
    return null
  } catch (error) {
    if (error instanceof RequestError || error instanceof SlotsQueryError) return error.code
    throw error
  }
}

async function slotTimes(deps: RequestsServiceDeps, location: string): Promise<string[]> {
  const result = await getSlots(deps, {
    tenantSlug: 'default',
    offer: 'einzelstunde',
    locations: [location],
  })
  return result.slots.map((s) => s.localStart.slice(11))
}

const ben = { name: 'Ben Beispiel', email: 'ben@example.test' }

describe('submitRequest', () => {
  it('stores the request with slot, studio, price and answer deadline', async () => {
    const { deps, requests } = requestDeps()
    const receipt = await submitRequest(deps, anna({ message: 'Rückenprobleme' }))

    expect(receipt).toEqual({
      reference: 'A-TEST1',
      status: 'requested',
      created: true,
      start: '2026-12-09T09:00:00.000Z',
      end: '2026-12-09T10:00:00.000Z',
      localStart: '2026-12-09T10:00',
      location: { slug: 'zug', name: 'Zug' },
      offer: {
        slug: 'einzelstunde',
        name: 'Einzelstunde',
        durationMinutes: 60,
        priceRappen: 14_000,
        currency: 'CHF',
      },
      answerBy: new Date(NOW + 24 * HOUR).toISOString(),
    })
    expect(requests.requests).toEqual([
      {
        id: 'request-1',
        tenantId: 'tenant-1',
        reference: 'A-TEST1',
        locationId: 'loc-zug',
        offerId: 'o2',
        studioId: 'mojo',
        roomId: 'mojo-1',
        customerName: 'Anna Muster',
        customerEmail: 'anna@example.test',
        customerPhone: '+41 79 000 00 00',
        message: 'Rückenprobleme',
        locale: 'de',
        submittedBy: 'person',
        personalDataRemovedAt: null,
        startsAt: wed(10),
        endsAt: wed(11),
        durationMinutes: 60,
        status: 'requested',
        expiresAt: NOW + 24 * HOUR,
        amountRappen: 14_000,
        currency: 'CHF',
        cancelledBy: null,
        cancellationFee: false,
        createdAt: NOW,
      },
    ])
    expect(requests.events).toEqual([
      { requestId: 'request-1', fromStatus: null, toStatus: 'requested', note: null, at: NOW },
    ])
  })

  it('defaults to English and translates the offer name in the receipt', async () => {
    const { deps, requests } = requestDeps()
    const { locale: _german, ...withoutLocale } = anna()
    const receipt = await submitRequest(deps, withoutLocale)
    expect(receipt.offer.name).toBe('Private session')
    expect(requests.requests[0]?.locale).toBe('en')
    void _german
  })

  it('uses duration and price of the offer and the room that is free', async () => {
    const feeds = { ...defaultFeeds(), 'feed-mojo-1': fresh([iv(wed(9), wed(12))]) }
    const { deps, requests } = requestDeps({ feeds })
    const receipt = await submitRequest(deps, anna({ offer: 'assessment', start: wed(9) }))
    expect(receipt.offer).toMatchObject({ durationMinutes: 90, priceRappen: 18_000 })
    expect(requests.requests[0]).toMatchObject({ endsAt: wed(10, 30), roomId: 'mojo-2' })
  })

  it('leaves payment to the payment part: a claim from the confirmation on, none if the studio charges', async () => {
    const direct = requestDeps()
    await submitRequest(direct.deps, anna())
    expect(direct.claim()).toBeUndefined()
    await confirmRequest(direct.deps, { tenantSlug: 'default', requestId: 'request-1' })
    expect(direct.claim()).toEqual({ status: 'open', billingAddress: null })

    const config = tenantConfig()
    config.locations[0]!.studios[0]!.paymentRoute = 'via_studio'
    const viaStudio = requestDeps({ config })
    await submitRequest(viaStudio.deps, anna())
    await confirmRequest(viaStudio.deps, { tenantSlug: 'default', requestId: 'request-1' })
    expect(viaStudio.claim()).toBeUndefined()
  })

  it('never returns the studio, the room or internal IDs to the customer', async () => {
    const { deps } = requestDeps()
    const text = JSON.stringify(await submitRequest(deps, anna()))
    for (const secret of ['mojo', 'request-1', 'tenant-1', 'loc-zug']) {
      expect(text).not.toContain(secret)
    }
  })

  describe('only a slot that would be offered right now can be requested', () => {
    it.each([
      ['outside the own availability', { start: wed(13) }],
      ['not on the half-hour grid', { start: wed(10, 15) }],
      ['too late for the duration', { start: wed(11, 30) }],
      ['at a location where the trainer is not available then', { location: 'zuerich' }],
      ['within the lead time of 24 h', { start: NOW + 23 * HOUR }],
      ['in the past', { start: NOW - HOUR }],
    ])('rejects a start %s', async (_name, overrides) => {
      const { deps, requests } = requestDeps()
      expect(await errorCode(submitRequest(deps, anna(overrides)))).toBe('slot_unavailable')
      expect(requests.requests).toEqual([])
    })

    it('rejects a slot whose room has been taken in the meantime', async () => {
      const taken = fresh([iv(wed(10), wed(11))])
      const feeds = { ...defaultFeeds(), 'feed-mojo-1': taken, 'feed-mojo-2': taken }
      const { deps } = requestDeps({ feeds })
      expect(await errorCode(submitRequest(deps, anna()))).toBe('slot_unavailable')
    })

    it('rejects everything while a calendar cannot be read', async () => {
      const feeds = { ...defaultFeeds(), blocked: { ok: false, fetchedAt: null, events: [] } }
      const { deps } = requestDeps({ feeds })
      expect(await errorCode(submitRequest(deps, anna()))).toBe('slot_unavailable')
    })
  })

  it('rejects unknown or non-bookable offers and unknown locations', async () => {
    const { deps } = requestDeps()
    expect(await errorCode(submitRequest(deps, anna({ offer: 'nope' })))).toBe('unknown_offer')
    expect(await errorCode(submitRequest(deps, anna({ offer: 'trainingsgruppe' })))).toBe(
      'unknown_offer',
    )
    expect(await errorCode(submitRequest(deps, anna({ location: 'basel' })))).toBe(
      'unknown_location',
    )
    expect(await errorCode(submitRequest(deps, anna({ location: 'bern' })))).toBe(
      'unknown_location',
    )
  })

  it('returns the existing request on a double submission', async () => {
    const { deps, requests } = requestDeps()
    const first = await submitRequest(deps, anna())
    const again = await submitRequest(deps, anna({ email: 'Anna@Example.test' }))
    expect(again).toEqual({ ...first, created: false })
    expect(requests.requests).toHaveLength(1)
  })

  it('draws a new reference if the generated one is taken', async () => {
    const { deps, requests } = requestDeps()
    const references = ['A-SAME', 'A-SAME', 'A-SAME', 'A-OTHER']
    deps.generateReference = () => references.shift()!
    await submitRequest(deps, anna())
    const second = await submitRequest(deps, anna({ ...ben, start: wed(11) }))
    expect(second.reference).toBe('A-OTHER')
    expect(requests.requests.map((r) => r.reference)).toEqual(['A-SAME', 'A-OTHER'])
  })

  describe('by default a request does not hold its slot', () => {
    it('accepts several requests for the same time and keeps offering the slot', async () => {
      const { deps, requests } = requestDeps()
      await submitRequest(deps, anna())
      const second = await submitRequest(deps, anna(ben))
      expect(second.created).toBe(true)
      expect(requests.requests).toHaveLength(2)
      expect(await slotTimes(deps, 'zug')).toContain('10:00')
    })
  })

  describe('if open requests are set to hold their slot', () => {
    it('removes the slot and rejects a second request for it', async () => {
      const { deps, requests } = requestDeps({ config: holdingConfig() })
      await submitRequest(deps, anna())
      expect(await slotTimes(deps, 'zug')).toEqual(['09:00', '11:00'])
      expect(await errorCode(submitRequest(deps, anna(ben)))).toBe('slot_unavailable')
      expect(requests.requests).toHaveLength(1)
    })

    it('accepts only the first of two simultaneous requests', async () => {
      const { deps, requests } = requestDeps({ config: holdingConfig() })
      const results = await Promise.allSettled([
        submitRequest(deps, anna()),
        submitRequest(deps, anna(ben)),
      ])
      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
      expect(requests.requests).toHaveLength(1)
    })

    it('frees the slot again once the request has expired', async () => {
      const config = holdingConfig()
      config.requestExpiryHours = 1
      const { deps, clock } = requestDeps({ config })
      await submitRequest(deps, anna())
      clock.now = NOW + 59 * MINUTE
      expect(await slotTimes(deps, 'zug')).toEqual(['09:00', '11:00'])
      clock.now = NOW + 60 * MINUTE
      expect(await slotTimes(deps, 'zug')).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00'])
    })
  })
})

describe('confirmRequest', () => {
  it('confirms an open request and logs the change', async () => {
    const { deps, requests, clock } = requestDeps()
    await submitRequest(deps, anna())
    clock.now = NOW + 2 * HOUR
    const confirmed = await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-1' })
    expect(confirmed.status).toBe('confirmed')
    expect(requests.events.at(-1)).toEqual({
      requestId: 'request-1',
      fromStatus: 'requested',
      toStatus: 'confirmed',
      note: null,
      at: NOW + 2 * HOUR,
    })
  })

  it('blocks the time from then on, with travel time at the other location', async () => {
    const config = tenantConfig()
    // Available all Wednesday at both locations.
    const feeds = {
      ...defaultFeeds(),
      'avail-zug': fresh([iv(wed(8), wed(20))]),
      'avail-zuerich': fresh([iv(wed(8), wed(20))]),
    }
    const { deps } = requestDeps({ config, feeds })
    await submitRequest(deps, anna())
    expect(await slotTimes(deps, 'zug')).toContain('10:00')

    await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-1' })
    const zug = await slotTimes(deps, 'zug')
    expect(zug).not.toContain('09:30')
    expect(zug).not.toContain('10:00')
    expect(zug).not.toContain('10:30')
    expect(zug).toContain('09:00')
    expect(zug).toContain('11:00')
    // Zürich: nothing between 08:00 and 13:00 (2 h before 10:00 and after 11:00).
    expect((await slotTimes(deps, 'zuerich'))[0]).toBe('13:00')
  })

  it('refuses a second request for the same time once one is confirmed', async () => {
    const { deps, requests } = requestDeps()
    await submitRequest(deps, anna())
    await submitRequest(deps, anna(ben))
    await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-1' })

    expect(
      await errorCode(confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-2' })),
    ).toBe('conflict')
    expect(requests.requests[1]?.status).toBe('requested')
    // New requests for that time are no longer possible either.
    expect(await errorCode(submitRequest(deps, anna({ email: 'c@example.test' })))).toBe(
      'slot_unavailable',
    )
  })

  it('refuses a request that overlaps a confirmed one only partly', async () => {
    const { deps } = requestDeps()
    await submitRequest(deps, anna({ start: wed(10) }))
    await submitRequest(deps, anna({ ...ben, start: wed(10, 30) }))
    await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-2' })
    expect(
      await errorCode(confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-1' })),
    ).toBe('conflict')
  })

  it('allows back-to-back appointments at the same location', async () => {
    const { deps } = requestDeps()
    await submitRequest(deps, anna({ start: wed(10) }))
    await submitRequest(deps, anna({ ...ben, start: wed(11) }))
    await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-1' })
    const second = await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-2' })
    expect(second.status).toBe('confirmed')
  })

  it('refuses a request at the other location without enough travel time', async () => {
    const feeds = { ...defaultFeeds(), 'avail-zuerich': fresh([iv(wed(8), wed(20))]) }
    const { deps } = requestDeps({ feeds })
    await submitRequest(deps, anna({ start: wed(11) })) // Zug 11:00–12:00
    await submitRequest(deps, anna({ ...ben, location: 'zuerich', start: wed(13) }))
    await submitRequest(deps, anna({ ...ben, location: 'zuerich', start: wed(14) }))
    await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-1' })

    expect(
      await errorCode(confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-2' })),
    ).toBe('conflict')
    const later = await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-3' })
    expect(later.status).toBe('confirmed')
  })

  it('confirms only one of two requests confirmed at the same moment', async () => {
    const { deps, requests } = requestDeps()
    await submitRequest(deps, anna())
    await submitRequest(deps, anna(ben))
    const results = await Promise.allSettled([
      confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-1' }),
      confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-2' }),
    ])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(requests.requests.filter((r) => r.status === 'confirmed')).toHaveLength(1)
  })

  it('does not read the calendars again: the room may be booked by the operator herself', async () => {
    const { deps } = requestDeps()
    await submitRequest(deps, anna())
    // She has booked the room in the studio system; its feed now shows it as occupied.
    const occupied = fresh([iv(wed(10), wed(11))])
    deps.calendar = {
      getFeed: async () => occupied,
    }
    const confirmed = await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-1' })
    expect(confirmed.status).toBe('confirmed')
  })

  it('refuses unknown, already processed and expired requests', async () => {
    const { deps, clock } = requestDeps()
    const confirm = (requestId: string) =>
      errorCode(confirmRequest(deps, { tenantSlug: 'default', requestId }))
    expect(await confirm('nope')).toBe('not_found')

    await submitRequest(deps, anna())
    await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-1' })
    expect(await confirm('request-1')).toBe('not_open')

    await submitRequest(deps, anna({ ...ben, start: wed(11) }))
    clock.now = NOW + 24 * HOUR - MINUTE
    expect(await confirm('nope')).toBe('not_found')
    clock.now = NOW + 24 * HOUR
    expect(await confirm('request-2')).toBe('expired')
  })

  it('does not find requests of another tenant', async () => {
    const { deps, requests } = requestDeps()
    await submitRequest(deps, anna())
    requests.requests[0]!.tenantId = 'tenant-2'
    expect(
      await errorCode(confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-1' })),
    ).toBe('not_found')
  })
})

describe('declineRequest', () => {
  it('declines an open request and logs the reason', async () => {
    const { deps, requests } = requestDeps()
    await submitRequest(deps, anna())
    const declined = await declineRequest(deps, {
      tenantSlug: 'default',
      requestId: 'request-1',
      reason: 'Studio ausgebucht',
    })
    expect(declined.status).toBe('declined')
    expect(requests.events.at(-1)).toMatchObject({
      fromStatus: 'requested',
      toStatus: 'declined',
      note: 'Studio ausgebucht',
    })
  })

  it('refuses unknown and already processed requests', async () => {
    const { deps } = requestDeps()
    const decline = (requestId: string) =>
      errorCode(declineRequest(deps, { tenantSlug: 'default', requestId }))
    expect(await decline('nope')).toBe('not_found')
    await submitRequest(deps, anna())
    await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-1' })
    expect(await decline('request-1')).toBe('not_open')
  })
})

describe('expireRequests', () => {
  it('expires open requests after the answer deadline, and only those', async () => {
    const { deps, requests, clock } = requestDeps()
    await submitRequest(deps, anna())
    await submitRequest(deps, anna({ ...ben, start: wed(11) }))
    await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-1' })
    clock.now = NOW + HOUR
    await submitRequest(deps, anna({ email: 'c@example.test', start: wed(9) }))

    clock.now = NOW + 24 * HOUR - 1
    expect(await expireRequests(deps, 'default')).toEqual([])

    clock.now = NOW + 24 * HOUR
    const expired = await expireRequests(deps, 'default')
    expect(expired.map((r) => r.id)).toEqual(['request-2'])
    expect(requests.requests.map((r) => r.status)).toEqual(['confirmed', 'expired', 'requested'])
    expect(requests.events.at(-1)).toMatchObject({ fromStatus: 'requested', toStatus: 'expired' })
    expect(await expireRequests(deps, 'default')).toEqual([])
  })
})

describe('applyRetention (60 days)', () => {
  const personal = (r: {
    customerName: unknown
    customerEmail: unknown
    customerPhone: unknown
    message: unknown
  }) => [r.customerName, r.customerEmail, r.customerPhone, r.message]
  const confirm = (deps: RequestsServiceDeps, requestId: string) =>
    confirmRequest(deps, { tenantSlug: 'default', requestId })

  it('keeps only the name of a past, paid appointment', async () => {
    const { deps, requests, clock } = requestDeps()
    await submitRequest(deps, anna({ message: 'Rückenprobleme' }))
    await confirm(deps, 'request-1')
    await markRequestPaid(deps, { tenantSlug: 'default', requestId: 'request-1' })

    // The appointment ends on Wednesday at 11:00; a moment before 60 days later nothing happens.
    clock.now = wed(11) + 60 * DAY - 1
    expect(await applyRetention(deps, 'default')).toEqual({ appointments: 0, anonymized: 0 })
    expect(requests.requests[0]?.customerEmail).toBe('anna@example.test')

    clock.now = wed(11) + 60 * DAY
    expect(await applyRetention(deps, 'default')).toEqual({ appointments: 1, anonymized: 0 })
    const kept = requests.requests[0]!
    expect(personal(kept)).toEqual(['Anna Muster', null, null, null])
    // The chronicle itself stays complete.
    expect(kept).toMatchObject({
      status: 'confirmed',
      reference: 'A-TEST1',
      startsAt: wed(10),
      locationId: 'loc-zug',
      offerId: 'o2',
      amountRappen: 14_000,
      personalDataRemovedAt: clock.now,
    })
    // Processed once only.
    expect(await applyRetention(deps, 'default')).toEqual({ appointments: 0, anonymized: 0 })
  })

  it('keeps the contact data of an appointment until it is marked as paid', async () => {
    const { deps, requests, clock } = requestDeps()
    await submitRequest(deps, anna())
    await confirm(deps, 'request-1')
    clock.now = wed(11) + 200 * DAY
    expect(await applyRetention(deps, 'default')).toEqual({ appointments: 0, anonymized: 0 })
    expect(requests.requests[0]?.customerPhone).toBe('+41 79 000 00 00')

    await markRequestPaid(deps, { tenantSlug: 'default', requestId: 'request-1' })
    expect(await applyRetention(deps, 'default')).toEqual({ appointments: 1, anonymized: 0 })
    expect(requests.requests[0]?.customerPhone).toBeNull()
  })

  it('does not wait for a payment the studio collects itself', async () => {
    const config = tenantConfig()
    config.locations[0]!.studios[0]!.paymentRoute = 'via_studio'
    const { deps, clock } = requestDeps({ config })
    await submitRequest(deps, anna())
    await confirm(deps, 'request-1')
    clock.now = wed(11) + 60 * DAY
    expect(await applyRetention(deps, 'default')).toEqual({ appointments: 1, anonymized: 0 })
  })

  it('removes all personal data of declined and expired requests, also from the log', async () => {
    const { deps, requests, clock } = requestDeps()
    await submitRequest(deps, anna({ message: 'privat' }))
    await submitRequest(deps, anna({ ...ben, start: wed(11) }))
    await declineRequest(deps, {
      tenantSlug: 'default',
      requestId: 'request-1',
      reason: 'Frau Muster hat abgesagt',
    })
    clock.now = NOW + 24 * HOUR
    await expireRequests(deps, 'default')

    // Counted from the last status change: declined at NOW, expired one day later.
    clock.now = NOW + 60 * DAY
    expect(await applyRetention(deps, 'default')).toEqual({ appointments: 0, anonymized: 1 })
    expect(personal(requests.requests[0]!)).toEqual([null, null, null, null])
    expect(requests.events.filter((e) => e.requestId === 'request-1').map((e) => e.note)).toEqual([
      null,
      null,
    ])
    expect(personal(requests.requests[1]!)[0]).toBe('Ben Beispiel')

    clock.now = NOW + 61 * DAY
    expect(await applyRetention(deps, 'default')).toEqual({ appointments: 0, anonymized: 1 })
    // Anonymous, but still there for statistics.
    expect(requests.requests[1]).toMatchObject({
      status: 'expired',
      startsAt: wed(11),
      locationId: 'loc-zug',
      customerName: null,
    })
  })

  it('never touches open requests and uses the configured number of days', async () => {
    const config = tenantConfig()
    config.retentionDays = 10
    config.requestExpiryHours = 24 * 365
    const { deps, requests, clock } = requestDeps({ config })
    await submitRequest(deps, anna())
    await submitRequest(deps, anna({ ...ben, start: wed(11) }))
    await declineRequest(deps, { tenantSlug: 'default', requestId: 'request-2' })
    clock.now = NOW + 10 * DAY
    expect(await applyRetention(deps, 'default')).toEqual({ appointments: 0, anonymized: 1 })
    expect(requests.requests[0]?.customerEmail).toBe('anna@example.test')
  })
})

describe('markRequestPaid', () => {
  it('only applies to confirmed appointments awaiting payment', async () => {
    const { deps, claim } = requestDeps()
    await submitRequest(deps, anna())
    const pay = () =>
      errorCode(markRequestPaid(deps, { tenantSlug: 'default', requestId: 'request-1' }))
    expect(await pay()).toBe('not_open')
    await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-1' })
    expect(await pay()).toBeNull()
    expect(claim()?.status).toBe('paid')
    expect(await pay()).toBe('not_open')
  })
})
