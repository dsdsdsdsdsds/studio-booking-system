import { DAY, HOUR, MINUTE } from '@studio-booking/core'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app'
import { customerUrl, deliverMail, manageUrl } from '../src/mail/delivery'
import {
  RequestError,
  acceptAlternative,
  applyRetention,
  cancelRequest,
  cancellationTerms,
  confirmRequest,
  declineRequest,
  expireRequests,
  markRequestPaid,
  proposeAlternatives,
  submitRequest,
} from '../src/requests/service'
import type { RequestsServiceDeps } from '../src/requests/service'
import { getSlots } from '../src/slots/service'
import { NOW, defaultFeeds, fresh, iv, tenantConfig, wed, zh } from './fixtures'
import { LINK_SECRET, MAIL_SETTINGS, anna, holdingConfig, requestDeps } from './requests.fixtures'

const input = { tenantSlug: 'default', requestId: 'request-1' }
/** Thursday, 10 December 2026. */
const thu = (hour: number, minute = 0) => zh(2026, 12, 10, hour, minute)

/** Available on Wednesday and Thursday, 09:00–17:00, at both locations. */
function wideFeeds() {
  const both = fresh([iv(wed(9), wed(17)), iv(thu(9), thu(17))])
  return { ...defaultFeeds(), 'avail-zug': both, 'avail-zuerich': both }
}

async function errorCode(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise
    return null
  } catch (error) {
    if (error instanceof RequestError) return error.code
    throw error
  }
}

async function slotTimes(deps: RequestsServiceDeps, location: string, day: string) {
  const result = await getSlots(deps, {
    tenantSlug: 'default',
    offer: 'einzelstunde',
    locations: [location],
    from: day,
    to: day,
  })
  return result.slots.map((s) => s.localStart.slice(11))
}

const choices = [
  { location: 'zug', start: wed(14) },
  { location: 'zuerich', start: thu(10) },
]

describe('proposeAlternatives', () => {
  it('stores one to three free times and gives the customer 24 h to choose', async () => {
    const { deps, requests, clock } = requestDeps({ feeds: wideFeeds() })
    await submitRequest(deps, anna())
    clock.now = NOW + HOUR
    const request = await proposeAlternatives(deps, {
      ...input,
      choices,
      message: 'Am Morgen ist das Studio leider besetzt.',
    })
    expect(request).toMatchObject({
      status: 'alternative_proposed',
      expiresAt: NOW + HOUR + 24 * HOUR,
      // The requested time itself stays on record until one of the proposals is accepted.
      startsAt: wed(10),
    })
    expect(await requests.listProposals('tenant-1', 'request-1')).toEqual([
      {
        id: 'proposal-1',
        locationId: 'loc-zug',
        studioId: 'mojo',
        roomId: 'mojo-1',
        startsAt: wed(14),
        endsAt: wed(15),
      },
      {
        id: 'proposal-2',
        locationId: 'loc-zuerich',
        studioId: 'xoxo',
        roomId: 'xoxo-1',
        startsAt: thu(10),
        endsAt: thu(11),
      },
    ])
    expect(requests.events.at(-1)).toMatchObject({
      fromStatus: 'requested',
      toStatus: 'alternative_proposed',
      note: 'Am Morgen ist das Studio leider besetzt.',
    })
    expect(requests.outbox.at(-1)?.kind).toBe('alternative_proposed_customer')
  })

  it('only accepts one to three different times that are free right now', async () => {
    const { deps, requests } = requestDeps({ feeds: wideFeeds() })
    await submitRequest(deps, anna())
    const propose = (list: typeof choices) =>
      errorCode(proposeAlternatives(deps, { ...input, choices: list }))
    expect(await propose([])).toBe('invalid_alternatives')
    expect(await propose([choices[0]!, choices[0]!])).toBe('invalid_alternatives')
    expect(
      await propose([13, 14, 15, 16].map((hour) => ({ location: 'zug', start: wed(hour) }))),
    ).toBe('invalid_alternatives')
    expect(await propose([{ location: 'zug', start: wed(18) }])).toBe('slot_unavailable')
    expect(await propose([{ location: 'zug', start: wed(14, 15) }])).toBe('slot_unavailable')
    expect(requests.requests[0]?.status).toBe('requested')
  })

  it('is only possible for an open request that can still be answered', async () => {
    const { deps, clock } = requestDeps({ feeds: wideFeeds() })
    const propose = (requestId: string) =>
      errorCode(proposeAlternatives(deps, { tenantSlug: 'default', requestId, choices }))
    expect(await propose('nope')).toBe('not_found')
    await submitRequest(deps, anna())
    await submitRequest(deps, anna({ email: 'ben@example.test', start: wed(11) }))
    await confirmRequest(deps, input)
    expect(await propose('request-1')).toBe('not_open')
    clock.now = NOW + 24 * HOUR
    expect(await propose('request-2')).toBe('expired')
  })

  it('does not hold the proposed times by default, but does if requests hold their slot', async () => {
    const open = requestDeps({ feeds: wideFeeds() })
    await submitRequest(open.deps, anna())
    await proposeAlternatives(open.deps, { ...input, choices })
    expect(await slotTimes(open.deps, 'zug', '2026-12-09')).toContain('14:00')

    const holding = requestDeps({ config: holdingConfig(), feeds: wideFeeds() })
    await submitRequest(holding.deps, anna())
    expect(await slotTimes(holding.deps, 'zug', '2026-12-09')).not.toContain('10:00')
    await proposeAlternatives(holding.deps, { ...input, choices })
    const zug = await slotTimes(holding.deps, 'zug', '2026-12-09')
    // The originally requested time is free again, the proposed one is held.
    expect(zug).toContain('10:00')
    expect(zug).not.toContain('14:00')
    // … with the travel time around the proposal in Zürich on Thursday.
    expect(await slotTimes(holding.deps, 'zug', '2026-12-10')).toEqual([
      '13:00',
      '13:30',
      '14:00',
      '14:30',
      '15:00',
      '15:30',
      '16:00',
    ])
  })
})

describe('withdrawing or replacing proposals', () => {
  async function proposed() {
    const context = requestDeps({ feeds: wideFeeds() })
    await submitRequest(context.deps, anna())
    await proposeAlternatives(context.deps, { ...input, choices })
    return context
  }

  it('lets the operator decline while the customer has not answered', async () => {
    const { deps, requests, mailDeps, mailer, customer } = await (async () => {
      const context = await proposed()
      return { ...context, customer: 'proposal-1' }
    })()
    const declined = await declineRequest(deps, { ...input, reason: 'Leider doch nicht möglich.' })
    expect(declined.status).toBe('declined')
    expect(await requests.listProposals('tenant-1', 'request-1')).toEqual([])
    expect(requests.events.at(-1)).toMatchObject({
      fromStatus: 'alternative_proposed',
      toStatus: 'declined',
    })
    // The customer can no longer accept, and is told why.
    expect(await errorCode(acceptAlternative(deps, { ...input, proposalId: customer }))).toBe(
      'not_open',
    )
    await deliverMail(mailDeps, 'default')
    expect(mailer.sent.at(-1)?.text).toContain('Leider doch nicht möglich.')
  })

  it("replaces earlier proposals and restarts the customer's deadline", async () => {
    const { deps, requests, clock } = await proposed()
    clock.now = NOW + 30 * MINUTE
    const request = await proposeAlternatives(deps, {
      ...input,
      choices: [{ location: 'zug', start: wed(16) }],
    })
    expect(request).toMatchObject({
      status: 'alternative_proposed',
      expiresAt: NOW + 30 * MINUTE + 24 * HOUR,
    })
    expect((await requests.listProposals('tenant-1', 'request-1')).map((p) => p.startsAt)).toEqual([
      wed(16),
    ])
    // The earlier proposals are gone for the customer too.
    expect(await errorCode(acceptAlternative(deps, { ...input, proposalId: 'proposal-1' }))).toBe(
      'not_found',
    )
  })

  it('is no longer possible once the proposals have expired or were accepted', async () => {
    const { deps, clock } = await proposed()
    const again = () => errorCode(proposeAlternatives(deps, { ...input, choices }))
    clock.now = NOW + 24 * HOUR
    expect(await again()).toBe('expired')
    clock.now = NOW
    await acceptAlternative(deps, { ...input, proposalId: 'proposal-1' })
    await confirmRequest(deps, input)
    expect(await again()).toBe('not_open')
    expect(await errorCode(declineRequest(deps, input))).toBe('not_open')
  })
})

describe('acceptAlternative', () => {
  async function proposed(options: Parameters<typeof requestDeps>[0] = { feeds: wideFeeds() }) {
    const context = requestDeps(options)
    await submitRequest(context.deps, anna())
    await proposeAlternatives(context.deps, { ...input, choices })
    return context
  }

  it('moves the request to the chosen time and opens it again for the operator', async () => {
    const { deps, requests, clock } = await proposed()
    // Half an hour later (the calendar data of the fixtures is fresh for one hour).
    clock.now = NOW + 30 * MINUTE
    const request = await acceptAlternative(deps, { ...input, proposalId: 'proposal-2' })
    expect(request).toMatchObject({
      status: 'requested',
      locationId: 'loc-zuerich',
      studioId: 'xoxo',
      roomId: 'xoxo-1',
      startsAt: thu(10),
      endsAt: thu(11),
      expiresAt: NOW + 30 * MINUTE + 24 * HOUR,
    })
    expect(await requests.listProposals('tenant-1', 'request-1')).toEqual([])
    expect(requests.outbox.slice(-2).map((m) => m.kind)).toEqual([
      'request_received_customer',
      'alternative_accepted_operator',
    ])
    // The operator confirms as usual.
    expect((await confirmRequest(deps, input)).status).toBe('confirmed')
  })

  it('also works when requests hold their slot (its own proposal is not in the way)', async () => {
    const { deps } = await proposed({ config: holdingConfig(), feeds: wideFeeds() })
    const request = await acceptAlternative(deps, { ...input, proposalId: 'proposal-1' })
    expect(request).toMatchObject({ status: 'requested', startsAt: wed(14) })
    expect(await slotTimes(deps, 'zug', '2026-12-09')).not.toContain('14:00')
    // The other proposal is released.
    expect(await slotTimes(deps, 'zuerich', '2026-12-10')).toContain('10:00')
  })

  it('refuses a time that has been taken in the meantime', async () => {
    const { deps, requests } = await proposed()
    // Someone else was confirmed for Wednesday 14:00 in Zug.
    await submitRequest(deps, anna({ email: 'ben@example.test', start: wed(14) }))
    await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-2' })
    expect(await errorCode(acceptAlternative(deps, { ...input, proposalId: 'proposal-1' }))).toBe(
      'slot_unavailable',
    )
    expect(requests.requests[0]?.status).toBe('alternative_proposed')
    // The other proposal can still be accepted.
    expect((await acceptAlternative(deps, { ...input, proposalId: 'proposal-2' })).status).toBe(
      'requested',
    )
  })

  it('refuses unknown proposals, other states and expired proposals', async () => {
    const { deps, clock } = await proposed()
    const accept = (proposalId: string) =>
      errorCode(acceptAlternative(deps, { ...input, proposalId }))
    expect(await accept('proposal-9')).toBe('not_found')
    clock.now = NOW + 24 * HOUR
    expect(await accept('proposal-1')).toBe('expired')
    clock.now = NOW
    await acceptAlternative(deps, { ...input, proposalId: 'proposal-1' })
    expect(await accept('proposal-2')).toBe('not_open')
  })

  it('lets unanswered proposals expire and tells the customer', async () => {
    const { deps, requests, clock, mailDeps, mailer } = await proposed()
    clock.now = NOW + 24 * HOUR
    const expired = await expireRequests(deps, 'default')
    expect(expired.map((r) => r.status)).toEqual(['expired'])
    expect(requests.events.at(-1)).toMatchObject({
      fromStatus: 'alternative_proposed',
      toStatus: 'expired',
    })
    expect(await requests.listProposals('tenant-1', 'request-1')).toEqual([])
    await deliverMail(mailDeps, 'default')
    expect(mailer.sent.at(-1)?.subject).toBe('Deine Anfrage A-TEST1 ist verfallen')
  })
})

describe('cancelRequest', () => {
  async function confirmed(options: Parameters<typeof requestDeps>[0] = {}) {
    const context = requestDeps(options)
    await submitRequest(context.deps, anna())
    await confirmRequest(context.deps, input)
    return context
  }
  const cancel = (deps: RequestsServiceDeps, by: 'customer' | 'operator', message?: string) =>
    cancelRequest(deps, { ...input, by, ...(message ? { message } : {}) })

  it('is free of charge for the customer until 24 h before the appointment', async () => {
    const { deps, requests, clock, claim } = await confirmed()
    expect(claim()?.status).toBe('open')
    expect(cancellationTerms(requests.requests[0]!, tenantConfig(), NOW)).toEqual({
      possible: true,
      free: true,
      freeUntil: wed(10) - 24 * HOUR,
      series: false,
    })
    clock.now = wed(10) - 24 * HOUR
    const request = await cancel(deps, 'customer', 'Bin krank.')
    expect(request).toMatchObject({
      status: 'cancelled',
      cancelledBy: 'customer',
      cancellationFee: false,
    })
    // Nothing is owed any more: the payment part keeps no claim.
    expect(claim()).toBeUndefined()
    expect(requests.events.at(-1)).toMatchObject({
      fromStatus: 'confirmed',
      toStatus: 'cancelled',
      note: 'Bin krank.',
    })
    expect(requests.outbox.slice(-2).map((m) => m.kind)).toEqual([
      'request_cancelled_customer',
      'request_cancelled_operator',
    ])
  })

  it('leaves the full amount due if the customer cancels later than that', async () => {
    const { deps, clock, claim } = await confirmed()
    clock.now = wed(10) - 24 * HOUR + MINUTE
    expect(await cancel(deps, 'customer')).toMatchObject({
      status: 'cancelled',
      cancellationFee: true,
    })
    expect(claim()?.status).toBe('open')
  })

  it('uses the configured number of hours', async () => {
    const config = tenantConfig()
    config.freeCancellationHours = 48
    const { deps, clock } = await confirmed({ config })
    clock.now = wed(10) - 30 * HOUR
    expect((await cancel(deps, 'customer')).cancellationFee).toBe(true)
  })

  it('never costs the customer anything if the operator cancels', async () => {
    const { deps, requests, clock, claim } = await confirmed()
    clock.now = wed(10) - HOUR
    const request = await cancel(deps, 'operator', 'Ich bin leider krank.')
    expect(request).toMatchObject({ cancelledBy: 'operator', cancellationFee: false })
    expect(claim()).toBeUndefined()
    // Only the customer needs to be told.
    expect(requests.outbox.at(-1)?.kind).toBe('request_cancelled_customer')
    expect(requests.outbox.filter((m) => m.kind === 'request_cancelled_operator')).toEqual([])
  })

  it('keeps «paid» when an already paid appointment is cancelled (refund by hand)', async () => {
    const { deps, claim } = await confirmed()
    await markRequestPaid(deps, input)
    expect(await cancel(deps, 'customer')).toMatchObject({ cancellationFee: false })
    expect(claim()?.status).toBe('paid')
  })

  it('frees the time again, including the travel time elsewhere', async () => {
    const { deps } = await confirmed({ feeds: wideFeeds() })
    expect(await slotTimes(deps, 'zug', '2026-12-09')).not.toContain('10:00')
    expect((await slotTimes(deps, 'zuerich', '2026-12-09'))[0]).toBe('13:00')
    await cancel(deps, 'customer')
    expect(await slotTimes(deps, 'zug', '2026-12-09')).toContain('10:00')
    expect((await slotTimes(deps, 'zuerich', '2026-12-09'))[0]).toBe('09:00')
  })

  it('lets the customer withdraw an open request or decline all proposals at no cost', async () => {
    const { deps, requests } = requestDeps({ feeds: wideFeeds() })
    await submitRequest(deps, anna())
    await submitRequest(deps, anna({ email: 'ben@example.test', start: wed(11) }))
    await proposeAlternatives(deps, { tenantSlug: 'default', requestId: 'request-2', choices })

    expect(await cancel(deps, 'customer')).toMatchObject({
      status: 'cancelled',
      cancellationFee: false,
    })
    const second = await cancelRequest(deps, {
      tenantSlug: 'default',
      requestId: 'request-2',
      by: 'customer',
    })
    expect(second.status).toBe('cancelled')
    expect(await requests.listProposals('tenant-1', 'request-2')).toEqual([])
  })

  it('is not possible once the appointment has started or the request is closed', async () => {
    const { deps, clock } = await confirmed()
    clock.now = wed(10)
    expect(await errorCode(cancel(deps, 'customer'))).toBe('expired')
    clock.now = NOW
    await cancel(deps, 'operator')
    expect(await errorCode(cancel(deps, 'customer'))).toBe('not_open')
    expect(
      await errorCode(cancelRequest(deps, { ...input, requestId: 'nope', by: 'customer' })),
    ).toBe('not_found')
  })

  it('keeps the contact data of a late cancellation until it is paid, then anonymises', async () => {
    const { deps, requests, clock, claim } = await confirmed()
    clock.now = wed(10) - HOUR
    await cancel(deps, 'customer')
    clock.now = wed(10) + 100 * DAY
    expect(await applyRetention(deps, 'default')).toEqual({ appointments: 0, anonymized: 0 })
    expect(requests.requests[0]?.customerEmail).toBe('anna@example.test')

    await markRequestPaid(deps, input)
    expect(claim()?.status).toBe('paid')
    clock.now += 60 * DAY
    expect(await applyRetention(deps, 'default')).toEqual({ appointments: 0, anonymized: 1 })
    expect(requests.requests[0]?.customerName).toBeNull()
  })
})

describe('e-mails for alternatives and cancellations', () => {
  it('sends the proposals with the link to choose, then the operator learns of the choice', async () => {
    const { deps, mailDeps, mailer, requests } = requestDeps({ feeds: wideFeeds() })
    await submitRequest(deps, anna())
    await proposeAlternatives(deps, { ...input, choices, message: 'Vormittags ist besetzt.' })
    await deliverMail(mailDeps, 'default')
    const proposal = mailer.sent.at(-1)!
    const link = customerUrl(requests.requests[0]!, mailDeps)
    expect(proposal.to).toBe('anna@example.test')
    expect(proposal.subject).toBe('Deine Anfrage A-TEST1: Terminvorschläge')
    expect(proposal.text).toBe(
      [
        'Hallo Anna Muster',
        '',
        'Leider ist die gewünschte Zeit (Mittwoch, 9. Dezember 2026, 10:00–11:00 Uhr) nicht möglich. Stattdessen kann ich dir anbieten:',
        '',
        '  - Mittwoch, 9. Dezember 2026, 14:00–15:00 Uhr, Zug (5 Gehminuten vom Bahnhof Zug)',
        '  - Donnerstag, 10. Dezember 2026, 10:00–11:00 Uhr, Zürich',
        '',
        'Vormittags ist besetzt.',
        '',
        `Bitte wähle bis Dienstag, 8. Dezember 2026, 08:00 Uhr hier eine Zeit aus: ${link}`,
        'Danach verfallen die Vorschläge. Deine Wahl bestätige ich dir, sobald der Raum gebucht ist.',
        '',
        'Freundliche Grüsse',
        'Pilates Beispiel',
      ].join('\n'),
    )
    // Never the operator's link, never the studio.
    expect(proposal.text).not.toContain('/a/')
    expect(proposal.text).not.toContain('Mojo')

    await acceptAlternative(deps, { ...input, proposalId: 'proposal-2' })
    await deliverMail(mailDeps, 'default')
    const [customer, operator] = mailer.sent.slice(-2)
    expect(customer!.subject).toBe('Deine Anfrage A-TEST1 ist eingegangen')
    expect(customer!.text).toContain('Donnerstag, 10. Dezember 2026, 10:00–11:00 Uhr')
    expect(operator!.to).toBe('trainerin@example.test')
    expect(operator!.subject).toContain('Vorschlag angenommen A-TEST1: Einzelstunde, Zürich')
    expect(operator!.text).toContain('Der Kunde hat einen deiner Vorschläge angenommen.')
    expect(operator!.text).toContain('Vorgesehenes Studio: Studio xoxo, Raum 1')
    expect(operator!.text).toContain('?do=confirm')
  })

  it('gives the customer the link to withdraw or cancel', async () => {
    const { deps, mailDeps, mailer, requests } = requestDeps()
    await submitRequest(deps, anna())
    await confirmRequest(deps, input)
    await deliverMail(mailDeps, 'default')
    const link = customerUrl(requests.requests[0]!, mailDeps)
    expect(link.startsWith('https://api.example.test/r/c1.request-1.')).toBe(true)
    expect(mailer.sent[0]!.text).toContain(`kannst du die Anfrage hier zurückziehen: ${link}`)
    const confirmation = mailer.sent.at(-1)!.text
    expect(confirmation).toContain('Absage: kostenlos bis 24 Stunden vor dem Termin')
    expect(confirmation).toContain(`Absagen kannst du über diesen Link: ${link}`)
  })

  it('confirms a cancellation in time to the customer and tells the operator', async () => {
    const { deps, mailDeps, mailer } = requestDeps()
    await submitRequest(deps, anna())
    await confirmRequest(deps, input)
    await cancelRequest(deps, { ...input, by: 'customer', message: 'Bin leider krank.' })
    await deliverMail(mailDeps, 'default')
    const [customer, operator] = mailer.sent.slice(-2)
    expect(customer!.subject).toBe(
      'Storniert: Einzelstunde am Mittwoch, 9. Dezember 2026, 10:00–11:00 Uhr',
    )
    expect(customer!.text).toContain('Dein Termin ist storniert:')
    expect(customer!.text).toContain('Es entstehen dir keine Kosten.')
    expect(customer!.text).not.toContain('Bin leider krank.')

    expect(operator!.to).toBe('trainerin@example.test')
    expect(operator!.subject).toContain('Storno A-TEST1: Einzelstunde, Zug')
    for (const expected of [
      'Der Kunde hat den bestätigten Termin storniert:',
      'Anna Muster',
      'Bitte storniere die Studiobuchung selbst.',
      'Rechtzeitig storniert: Es ist nichts geschuldet.',
      '/a/v1.request-1.',
    ]) {
      expect(operator!.text).toContain(expected)
    }
    expect(operator!.text).toMatch(/Nachricht des Kunden:\s+Bin leider krank\./)
    expect(operator!.text).not.toContain('zurückerstatten')
  })

  it('names the amount that stays due after a late cancellation', async () => {
    const { deps, mailDeps, mailer, clock } = requestDeps()
    await submitRequest(deps, anna())
    await confirmRequest(deps, input)
    clock.now = wed(10) - 2 * HOUR
    await cancelRequest(deps, { ...input, by: 'customer' })
    await deliverMail(mailDeps, 'default')
    const [customer, operator] = mailer.sent.slice(-2)
    expect(customer!.text).toContain(
      'Da die Absage weniger als 24 Stunden vor dem Termin kam, bleibt der volle Betrag von CHF 140.00 geschuldet.',
    )
    expect(operator!.text).toContain(
      'Zu spät storniert: Der volle Betrag von CHF 140.00 bleibt geschuldet.',
    )
  })

  it('mentions the refund when a paid appointment is cancelled', async () => {
    const { deps, mailDeps, mailer } = requestDeps()
    await submitRequest(deps, anna())
    await confirmRequest(deps, input)
    await markRequestPaid(deps, input)
    await cancelRequest(deps, { ...input, by: 'customer' })
    await deliverMail(mailDeps, 'default')
    const [customer, operator] = mailer.sent.slice(-2)
    expect(customer!.text).toContain('Den bereits bezahlten Betrag erstatte ich dir zurück.')
    expect(operator!.text).toContain(
      'Der Kunde hat bereits bezahlt: bitte CHF 140.00 zurückerstatten.',
    )
  })

  it("passes on the operator's message when she cancels", async () => {
    const { deps, mailDeps, mailer } = requestDeps()
    await submitRequest(deps, anna())
    await confirmRequest(deps, input)
    await cancelRequest(deps, {
      ...input,
      by: 'operator',
      message: 'Ich bin krank. Passt Freitag?',
    })
    await deliverMail(mailDeps, 'default')
    const mail = mailer.sent.at(-1)!
    expect(mail.to).toBe('anna@example.test')
    expect(mail.text).toContain('Leider muss ich deinen Termin absagen:')
    expect(mail.text).toContain('Ich bin krank. Passt Freitag?')
    expect(mail.text).toContain('Es entstehen dir keine Kosten.')
    expect(mail.text).toContain('https://www.example.test/termin')
  })

  it('tells both sides when an open request is withdrawn, in English too', async () => {
    const config = tenantConfig()
    config.operatorLocale = 'en'
    const { deps, mailDeps, mailer } = requestDeps({ config })
    await submitRequest(deps, anna({ locale: 'en' }))
    await cancelRequest(deps, { ...input, by: 'customer' })
    await deliverMail(mailDeps, 'default')
    const [customer, operator] = mailer.sent.slice(-2)
    expect(customer!.subject).toBe('Your request A-TEST1 has been withdrawn')
    expect(customer!.text).toContain('Your request has been withdrawn:')
    expect(customer!.text).not.toMatch(/costs|refund|due/)
    expect(operator!.subject).toContain('Cancellation A-TEST1: Private session, Zug')
    expect(operator!.text).toContain('The customer withdrew the request:')
    expect(operator!.text).not.toContain('studio booking')
  })

  it('writes proposals and cancellations in English', async () => {
    const { deps, mailDeps, mailer, clock } = requestDeps({ feeds: wideFeeds() })
    await submitRequest(deps, anna({ locale: 'en' }))
    await proposeAlternatives(deps, { ...input, choices })
    await deliverMail(mailDeps, 'default')
    const proposal = mailer.sent.at(-1)!
    expect(proposal.subject).toBe('Your request A-TEST1: alternative times')
    expect(proposal.text).toContain(
      'Unfortunately the time you requested (Wednesday, 9 December 2026, 10:00–11:00) is not possible. Instead I can offer you:',
    )
    expect(proposal.text).toContain(
      '  - Wednesday, 9 December 2026, 14:00–15:00, Zug (5 minutes on foot from Zug station)',
    )
    expect(proposal.text).toContain('Please choose one here by Tuesday, 8 December 2026, 08:00:')

    await acceptAlternative(deps, { ...input, proposalId: 'proposal-1' })
    await confirmRequest(deps, input)
    clock.now = wed(14) - HOUR
    await cancelRequest(deps, { ...input, by: 'customer' })
    await deliverMail(mailDeps, 'default')
    const cancelled = mailer.sent.filter((m) => m.to === 'anna@example.test').at(-1)!
    expect(cancelled.subject).toBe(
      'Cancelled: Private session on Wednesday, 9 December 2026, 14:00–15:00',
    )
    expect(cancelled.text).toContain(
      'As the cancellation came less than 24 hours before the appointment, the full amount of CHF 140.00 remains due.',
    )
  })
})

function buildApp(context: ReturnType<typeof requestDeps>) {
  return createApp({
    ...context.deps,
    tenantSlug: 'default',
    corsOrigins: [],
    mail: MAIL_SETTINGS,
    linkSecret: LINK_SECRET,
  })
}

describe('pages for alternatives and cancellations', () => {
  async function setup(options: Parameters<typeof requestDeps>[0] = { feeds: wideFeeds() }) {
    const context = requestDeps(options)
    const app = buildApp(context)
    await submitRequest(context.deps, anna())
    const request = context.requests.requests[0]!
    const operator = new URL(manageUrl(request, context.mailDeps)).pathname
    const customer = new URL(customerUrl(request, context.mailDeps)).pathname
    const post = (path: string, body: string) =>
      app.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
      })
    const page = async (path: string) => (await app.request(path)).text()
    return { ...context, app, operator, customer, post, page }
  }
  const slot = (location: string, start: number) =>
    `slot=${encodeURIComponent(`${location}|${new Date(start).toISOString()}`)}`

  it('lets the operator pick alternatives from the free times of a week', async () => {
    const { operator, page, post, requests } = await setup()
    expect(await page(operator)).toContain(`${operator}/alternatives`)

    const list = await page(`${operator}/alternatives`)
    for (const expected of [
      'Andere Zeiten vorschlagen',
      'Mittwoch, 9. Dezember 2026',
      'Donnerstag, 10. Dezember 2026',
      `value="zug|${new Date(wed(14)).toISOString()}"`,
      `value="zuerich|${new Date(thu(10)).toISOString()}"`,
      'from=2026-12-16',
      'from=2026-12-02',
    ]) {
      expect(list).toContain(expected)
    }
    // Opening the list changes nothing.
    expect(requests.requests[0]?.status).toBe('requested')
    expect(await page(`${operator}/alternatives?from=2026-12-16`)).toContain(
      'In dieser Woche sind keine Zeiten frei.',
    )

    const none = await post(`${operator}/alternatives`, 'message=x')
    expect(none.headers.get('location')).toBe(`${operator}?failed=invalid_alternatives`)
    expect(await page(`${operator}?failed=invalid_alternatives`)).toContain(
      'Bitte wähle eine bis drei Zeiten.',
    )

    const sent = await post(
      `${operator}/alternatives`,
      `${slot('zug', wed(14))}&${slot('zuerich', thu(10))}&message=${encodeURIComponent('Vormittags besetzt.')}`,
    )
    expect(sent.status).toBe(303)
    expect(sent.headers.get('location')).toBe(`${operator}?done=proposed`)
    expect(requests.requests[0]?.status).toBe('alternative_proposed')

    const after = await page(`${operator}?done=proposed`)
    expect(after).toContain('Die Vorschläge gehen per E-Mail an den Kunden.')
    expect(after).toContain('Alternative vorgeschlagen')
    expect(after).toContain('Mittwoch, 9. Dezember 2026, 14:00–15:00 Uhr')
    expect(after).not.toContain('value="confirm"')
    // While the customer has not answered, she can replace the proposals …
    expect(after).toContain('Vorschläge durch andere Zeiten ersetzen')
    expect(after).toContain('Vorschläge zurückziehen und ablehnen')
    const replaced = await post(`${operator}/alternatives`, slot('zug', wed(15)))
    expect(replaced.headers.get('location')).toBe(`${operator}?done=proposed`)
    expect((await requests.listProposals('tenant-1', 'request-1')).map((p) => p.startsAt)).toEqual([
      wed(15),
    ])
    expect(requests.outbox.filter((m) => m.kind === 'alternative_proposed_customer')).toHaveLength(
      2,
    )

    // … or withdraw them and decline.
    const withdrawn = await post(
      operator,
      `action=decline&message=${encodeURIComponent('Doch nicht.')}`,
    )
    expect(withdrawn.headers.get('location')).toBe(`${operator}?done=declined`)
    expect(requests.requests[0]?.status).toBe('declined')
    expect(await requests.listProposals('tenant-1', 'request-1')).toEqual([])
    expect(requests.outbox.at(-1)?.kind).toBe('request_declined_customer')
  })

  it('lets the customer choose a proposed time through their link', async () => {
    const { deps, customer, page, post, requests } = await setup()
    await proposeAlternatives(deps, { ...input, choices })

    const shown = await page(customer)
    for (const expected of [
      'Deine Anfrage A-TEST1',
      'Andere Zeiten vorgeschlagen – bitte wählen',
      'Mittwoch, 9. Dezember 2026, 14:00–15:00 Uhr',
      'Zug (5 Gehminuten vom Bahnhof Zug)',
      'Donnerstag, 10. Dezember 2026, 10:00–11:00 Uhr',
      'Diese Zeit wählen',
      'Keine davon passt mir',
      'value="proposal-2"',
    ]) {
      expect(shown).toContain(expected)
    }
    // Before the confirmation the customer never sees the studio or its address (K8).
    expect(shown).not.toContain('Mojo')
    expect(shown).not.toContain('Musterstrasse')
    expect(requests.requests[0]?.status).toBe('alternative_proposed')

    const accepted = await post(customer, 'action=accept&proposal=proposal-2')
    expect(accepted.headers.get('location')).toBe(`${customer}?done=accepted`)
    expect(requests.requests[0]).toMatchObject({ status: 'requested', startsAt: thu(10) })
    const after = await page(`${customer}?done=accepted`)
    expect(after).toContain('Deine Wahl ist eingegangen')
    expect(after).toContain('Donnerstag, 10. Dezember 2026, 10:00–11:00 Uhr')
    expect(after).not.toContain('Diese Zeit wählen')
  })

  it('tells the customer if a proposed time was just taken', async () => {
    const { deps, customer, page, post } = await setup()
    await proposeAlternatives(deps, { ...input, choices })
    await submitRequest(deps, anna({ email: 'ben@example.test', start: wed(14) }))
    await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-2' })
    const response = await post(customer, 'action=accept&proposal=proposal-1')
    expect(response.headers.get('location')).toBe(`${customer}?failed=slot_unavailable`)
    expect(await page(`${customer}?failed=slot_unavailable`)).toContain(
      'Diese Zeit wurde leider gerade vergeben.',
    )
  })

  it('lets the customer withdraw an open request', async () => {
    const { customer, page, post, requests } = await setup()
    expect(await page(customer)).toContain('Anfrage zurückziehen')
    const response = await post(customer, 'action=cancel')
    expect(response.headers.get('location')).toBe(`${customer}?done=withdrawn`)
    expect(requests.requests[0]).toMatchObject({ status: 'cancelled', cancelledBy: 'customer' })
    const after = await page(`${customer}?done=withdrawn`)
    expect(after).toContain('Die Anfrage ist zurückgezogen.')
    expect(after).not.toContain('Anfrage zurückziehen</button>')
  })

  it('shows the address once confirmed and what cancelling costs, then cancels', async () => {
    const { deps, customer, page, post, requests, clock } = await setup()
    await confirmRequest(deps, input)
    const inTime = await page(customer)
    expect(inTime).toContain('Studio Mojo, Musterstrasse 1, 6300 Zug')
    expect(inTime).toContain(
      'Bis Dienstag, 8. Dezember 2026, 10:00 Uhr kannst du kostenlos absagen.',
    )

    clock.now = wed(10) - 2 * HOUR
    const late = await page(customer)
    expect(late).toContain(
      'Der Termin ist in weniger als 24 Stunden: Sagst du jetzt ab, bleibt der volle Betrag von CHF 140.00 geschuldet.',
    )
    // Reading the page does not cancel.
    expect(requests.requests[0]?.status).toBe('confirmed')

    const response = await post(customer, 'action=cancel&message=Krank')
    expect(response.headers.get('location')).toBe(`${customer}?done=cancelled`)
    expect(requests.requests[0]).toMatchObject({ status: 'cancelled', cancellationFee: true })
    const after = await page(`${customer}?done=cancelled`)
    expect(after).toContain('Der Termin ist storniert.')
    expect(after).toContain('Zu spät abgesagt: Der volle Betrag von CHF 140.00 bleibt geschuldet.')
    expect(after).not.toContain('Musterstrasse')
  })

  it('lets the operator cancel a confirmed appointment and shows who cancelled', async () => {
    const { deps, operator, page, post, requests } = await setup()
    expect(await page(operator)).not.toContain('value="cancel"')
    await confirmRequest(deps, input)
    await markRequestPaid(deps, input)
    expect(await page(operator)).toContain('Termin stornieren')

    const response = await post(
      operator,
      `action=cancel&message=${encodeURIComponent('Bin krank.')}`,
    )
    expect(response.headers.get('location')).toBe(`${operator}?done=cancelled`)
    expect(requests.requests[0]).toMatchObject({ status: 'cancelled', cancelledBy: 'operator' })
    const after = await page(`${operator}?done=cancelled`)
    expect(after).toContain('Denk daran, die Studiobuchung zu stornieren.')
    expect(after).toContain('Storniert von')
    expect(after).toContain('Bereits bezahlt: Bitte den Betrag zurückerstatten.')
    expect(after).not.toContain('value="cancel"')
  })

  it('offers «paid» for a late cancellation that is still owed', async () => {
    const { deps, operator, page, post, clock, claim } = await setup()
    await confirmRequest(deps, input)
    clock.now = wed(10) - HOUR
    await cancelRequest(deps, { ...input, by: 'customer' })
    const shown = await page(operator)
    expect(shown).toContain('Zu spät storniert: Der volle Betrag bleibt geschuldet.')
    expect(shown).toContain('Als bezahlt markieren')
    await post(operator, 'action=paid')
    expect(claim()?.status).toBe('paid')
  })

  it('keeps both kinds of links apart and protects the customer page like the operator page', async () => {
    const { app, operator, customer, post, requests } = await setup()
    // The customer's token on the operator's route and the other way round: both invalid.
    expect((await app.request(operator.replace('/a/', '/r/'))).status).toBe(404)
    expect((await app.request(customer.replace('/r/', '/a/'))).status).toBe(404)
    expect((await post(customer.replace('/r/', '/a/'), 'action=confirm')).status).toBe(404)
    expect(requests.requests[0]?.status).toBe('requested')

    const response = await app.request(customer)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'")
    // The customer page offers nothing only the operator may do.
    const text = await response.text()
    expect(text).not.toMatch(/value="(confirm|decline|paid)"/)
    expect((await post(customer, 'action=confirm')).headers.get('location')).toBe(
      `${customer}?failed=other`,
    )
    expect(requests.requests[0]?.status).toBe('requested')
  })

  it('shows the customer page in English for a request made in English', async () => {
    const context = requestDeps({ feeds: wideFeeds() })
    const app = buildApp(context)
    await submitRequest(context.deps, anna({ locale: 'en' }))
    await proposeAlternatives(context.deps, { ...input, choices })
    const path = new URL(customerUrl(context.requests.requests[0]!, context.mailDeps)).pathname
    const text = await (await app.request(path)).text()
    for (const expected of [
      '<html lang="en">',
      'Your request A-TEST1',
      'Other times proposed – please choose',
      'Wednesday, 9 December 2026, 14:00–15:00',
      'Zug (5 minutes on foot from Zug station)',
      'Choose this time',
      'None of these suits me',
    ]) {
      expect(text).toContain(expected)
    }
    expect(await (await app.request('/r/nonsense')).text()).toContain('This link is invalid')
  })
})
