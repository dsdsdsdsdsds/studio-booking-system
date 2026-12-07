import { HOUR, MINUTE } from '@studio-booking/core'
import { describe, expect, it } from 'vitest'
import { deliverMail, manageUrl } from '../src/mail/delivery'
import {
  acceptAlternative,
  confirmRequest,
  expireRequests,
  proposeAlternatives,
  remindOfExpiringRequests,
  submitRequest,
} from '../src/requests/service'
import { NOW, tenantConfig, wed } from './fixtures'
import { anna, requestDeps } from './requests.fixtures'

const input = { tenantSlug: 'default', requestId: 'request-1' }

async function openRequest(config = tenantConfig()) {
  const context = requestDeps({ config })
  await submitRequest(context.deps, anna())
  await deliverMail(context.mailDeps, 'default')
  context.mailer.sent.length = 0
  const remind = async () =>
    (await remindOfExpiringRequests(context.deps, 'default')).map((r) => r.reference)
  return { ...context, remind }
}

describe('reminder before a request expires (A6)', () => {
  it('reminds the operator once, four hours before the deadline', async () => {
    const { clock, remind, mailer, mailDeps, requests } = await openRequest()
    clock.now = NOW + 20 * HOUR - MINUTE
    expect(await remind()).toEqual([])
    clock.now = NOW + 20 * HOUR
    expect(await remind()).toEqual(['A-TEST1'])
    clock.now = NOW + 21 * HOUR
    expect(await remind()).toEqual([])

    await deliverMail(mailDeps, 'default')
    expect(mailer.sent).toHaveLength(1)
    const mail = mailer.sent[0]!
    expect(mail.to).toBe('trainerin@example.test')
    expect(mail.subject).toBe(
      'Erinnerung: Anfrage A-TEST1 verfällt am Dienstag, 8. Dezember 2026, 08:00 Uhr',
    )
    const link = manageUrl(requests.requests[0]!, mailDeps)
    for (const expected of [
      'Diese Anfrage ist noch offen und verfällt bald.',
      'Anna Muster',
      `${link}?do=confirm`,
      `${link}?do=decline`,
    ]) {
      expect(mail.text).toContain(expected)
    }
  })

  it('writes in English when that is the language of the operator', async () => {
    const { clock, remind, mailer, mailDeps } = await openRequest({
      ...tenantConfig(),
      operatorLocale: 'en',
    })
    clock.now = NOW + 21 * HOUR
    await remind()
    await deliverMail(mailDeps, 'default')
    expect(mailer.sent[0]!.subject).toBe(
      'Reminder: request A-TEST1 expires on Tuesday, 8 December 2026, 08:00',
    )
    expect(mailer.sent[0]!.text).toContain('This request is still open and expires soon.')
  })

  it('leaves answered and expired requests alone', async () => {
    const answered = await openRequest()
    await confirmRequest(answered.deps, input)
    answered.clock.now = NOW + 21 * HOUR
    expect(await answered.remind()).toEqual([])

    const expired = await openRequest()
    expired.clock.now = NOW + 24 * HOUR
    expect(await expired.remind()).toEqual([])
    await expireRequests(expired.deps, 'default')
    expect(await expired.remind()).toEqual([])
  })

  it('sends nothing if the request was answered between reminder and delivery', async () => {
    const { clock, remind, deps, mailer, mailDeps } = await openRequest()
    clock.now = NOW + 21 * HOUR
    expect(await remind()).toEqual(['A-TEST1'])
    await confirmRequest(deps, input)
    await deliverMail(mailDeps, 'default')
    expect(mailer.sent.map((m) => m.to)).toEqual(['anna@example.test'])
  })

  it('does not remind of proposals waiting for the customer, but of the new deadline after', async () => {
    // A long lead, so that the reminder is due while the calendar data is still fresh.
    const { clock, remind, deps, requests } = await openRequest({
      ...tenantConfig(),
      expiryReminderHours: 23,
    })
    clock.now = NOW + HOUR
    expect(await remind()).toEqual(['A-TEST1'])
    await proposeAlternatives(deps, { ...input, choices: [{ location: 'zug', start: wed(11) }] })
    expect(await remind()).toEqual([])
    const [proposal] = await requests.listProposals('tenant-1', 'request-1')
    await acceptAlternative(deps, { ...input, proposalId: proposal!.id })
    // Open again with a new deadline of 24 hours: reminded of once more, 23 hours before it.
    expect(await remind()).toEqual([])
    clock.now += HOUR
    expect(await remind()).toEqual(['A-TEST1'])
    expect(await remind()).toEqual([])
  })

  it('can be switched off, and is off when the lead is not shorter than the deadline', async () => {
    for (const expiryReminderHours of [0, 24, 48]) {
      const { clock, remind } = await openRequest({ ...tenantConfig(), expiryReminderHours })
      clock.now = NOW + 23 * HOUR
      expect(await remind()).toEqual([])
    }
  })
})
