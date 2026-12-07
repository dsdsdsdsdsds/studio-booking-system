import { DAY, HOUR, MINUTE } from '@studio-booking/core'
import { describe, expect, it } from 'vitest'
import {
  signCustomerToken,
  signManageToken,
  verifyCustomerToken,
  verifyManageToken,
} from '../src/links/tokens'
import { createMailPump, customerUrl, deliverMail, manageUrl } from '../src/mail/delivery'
import { formatAppointment, formatDeadline, formatMoney } from '../src/mail/format'
import {
  applyRetention,
  confirmRequest,
  declineRequest,
  expireRequests,
  submitRequest,
} from '../src/requests/service'
import { loadEnv } from '../src/env'
import { NOW, TZ, tenantConfig, wed, zh } from './fixtures'
import { LINK_SECRET, anna, holdingConfig, requestDeps } from './requests.fixtures'

const input = { tenantSlug: 'default', requestId: 'request-1' }

describe('manage link tokens', () => {
  const token = signManageToken('request-1', NOW + HOUR, LINK_SECRET)

  it('verifies a genuine token until it expires', () => {
    expect(verifyManageToken(token, NOW, LINK_SECRET)).toBe('request-1')
    expect(verifyManageToken(token, NOW + HOUR - 1000, LINK_SECRET)).toBe('request-1')
    expect(verifyManageToken(token, NOW + HOUR, LINK_SECRET)).toBeNull()
  })

  it('accepts UUIDs as request IDs', () => {
    const id = '0b9f5c1e-3a5e-4c58-9a59-5d1f0c1d2e3f'
    expect(verifyManageToken(signManageToken(id, NOW + HOUR, LINK_SECRET), NOW, LINK_SECRET)).toBe(
      id,
    )
  })

  it('rejects tampered tokens, other secrets and garbage', () => {
    const [version, , expiry, sig] = token.split('.') as [string, string, string, string]
    const forged = [
      `${version}.request-2.${expiry}.${sig}`, // other request
      `${version}.request-1.${Number(expiry) + 999_999}.${sig}`, // longer validity
      `${version}.request-1.${expiry}.${sig.slice(0, -1)}A`,
      `v2.request-1.${expiry}.${sig}`,
      `${version}.request-1.${expiry}`,
      '',
      'a.b.c.d',
    ]
    for (const candidate of forged) {
      expect(verifyManageToken(candidate, NOW, LINK_SECRET)).toBeNull()
    }
    expect(verifyManageToken(token, NOW, 'another-secret-another-secret-123456')).toBeNull()
  })

  it('keeps operator and customer links apart', () => {
    const customer = signCustomerToken('request-1', NOW + HOUR, LINK_SECRET)
    expect(verifyCustomerToken(customer, NOW, LINK_SECRET)).toBe('request-1')
    // A customer's link never opens the operator's page, and the other way round.
    expect(verifyManageToken(customer, NOW, LINK_SECRET)).toBeNull()
    expect(verifyCustomerToken(token, NOW, LINK_SECRET)).toBeNull()
    // Relabelling the kind does not help: it is part of what is signed.
    expect(verifyManageToken(customer.replace(/^c1/, 'v1'), NOW, LINK_SECRET)).toBeNull()
  })

  it('refuses to sign IDs that could break the token format', () => {
    expect(() => signManageToken('a.b', NOW, LINK_SECRET)).toThrow()
    expect(() => signManageToken('', NOW, LINK_SECRET)).toThrow()
  })
})

describe('formatting for e-mails', () => {
  it('writes appointments and deadlines in Swiss German', () => {
    expect(formatAppointment(wed(10), wed(11, 30), TZ, 'de')).toBe(
      'Mittwoch, 9. Dezember 2026, 10:00–11:30 Uhr',
    )
    expect(formatDeadline(zh(2026, 7, 1, 8), TZ, 'de')).toBe('Mittwoch, 1. Juli 2026, 08:00 Uhr')
  })

  it('uses the local time on both sides of the time change', () => {
    // 07:00 UTC is 09:00 in summer and 08:00 in winter.
    expect(
      formatAppointment(Date.UTC(2026, 9, 24, 7), Date.UTC(2026, 9, 24, 8), TZ, 'de'),
    ).toContain('09:00–10:00')
    expect(
      formatAppointment(Date.UTC(2026, 9, 26, 7), Date.UTC(2026, 9, 26, 8), TZ, 'de'),
    ).toContain('08:00–09:00')
  })

  it('writes money with two decimals', () => {
    expect(formatMoney(14_000, 'CHF')).toBe('CHF 140.00')
    expect(formatMoney(18_050, 'CHF')).toBe('CHF 180.50')
    expect(formatMoney(5, 'CHF')).toBe('CHF 0.05')
  })
})

describe('e-mails for a request', () => {
  it('sends an acknowledgement to the customer and a notification to the operator', async () => {
    const { deps, mailDeps, mailer, requests } = requestDeps()
    await submitRequest(deps, anna({ message: 'Rückenprobleme' }))
    expect(requests.outbox.map((m) => [m.kind, m.status])).toEqual([
      ['request_received_customer', 'pending'],
      ['request_received_operator', 'pending'],
    ])
    expect(await deliverMail(mailDeps, 'default')).toEqual({
      sent: 2,
      retrying: 0,
      dropped: 0,
      givenUp: [],
    })
    expect(requests.outbox.map((m) => m.status)).toEqual(['sent', 'sent'])
    // Nothing is sent twice.
    expect(await deliverMail(mailDeps, 'default')).toEqual({
      sent: 0,
      retrying: 0,
      dropped: 0,
      givenUp: [],
    })

    const [customer, operator] = mailer.sent
    expect(customer).toMatchObject({
      to: 'anna@example.test',
      replyTo: 'trainerin@example.test',
      subject: 'Deine Anfrage A-TEST1 ist eingegangen',
    })
    expect(customer!.text).toContain('Hallo Anna Muster')
    expect(customer!.text).toContain('noch nicht bestätigt')
    expect(customer!.text).toContain('Mittwoch, 9. Dezember 2026, 10:00–11:00 Uhr')
    expect(customer!.text).toContain('Zug (5 Gehminuten vom Bahnhof Zug)')
    expect(customer!.text).toContain('CHF 140.00')
    expect(customer!.text).toContain('bis Dienstag, 8. Dezember 2026, 08:00 Uhr')
    expect(customer!.text).toContain('kann die Zeit noch anderweitig vergeben werden')
    expect(customer!.text).toContain('Pilates Beispiel')
    // Informal address throughout.
    for (const mail of mailer.sent.filter((m) => m.to === 'anna@example.test')) {
      expect(mail.text.replace('Sie ist eingegangen', '')).not.toMatch(/\b(Sie|Ihnen|Ihre?)\b/)
    }

    expect(operator).toMatchObject({ to: 'trainerin@example.test', replyTo: 'anna@example.test' })
    expect(operator!.subject).toContain('Neue Anfrage A-TEST1: Einzelstunde, Zug')
    for (const expected of [
      'Anna Muster',
      'anna@example.test',
      '+41 79 000 00 00',
      'Rückenprobleme',
      'Vorgesehenes Studio: Studio Mojo, Raum 1',
      'Studio buchen: https://portal.example.test/mojo',
      '?do=confirm',
      '?do=decline',
    ]) {
      expect(operator!.text).toContain(expected)
    }
  })

  it('never tells the customer the studio or its address before the confirmation (K8)', async () => {
    const { deps, mailDeps, mailer } = requestDeps()
    await submitRequest(deps, anna())
    await declineRequest(deps, input)
    await deliverMail(mailDeps, 'default')
    const toCustomer = mailer.sent.filter((m) => m.to === 'anna@example.test')
    expect(toCustomer).toHaveLength(2)
    for (const mail of toCustomer) {
      expect(mail.text).not.toContain('Mojo')
      expect(mail.text).not.toContain('Musterstrasse')
      // The operator's link must never reach the customer.
      expect(mail.text).not.toContain('/a/')
    }
  })

  it('says that the time is held if open requests hold their slot', async () => {
    const { deps, mailDeps, mailer } = requestDeps({ config: holdingConfig() })
    await submitRequest(deps, anna())
    await deliverMail(mailDeps, 'default')
    expect(mailer.sent[0]!.text).toContain('Die Zeit ist bis dahin für dich vorgemerkt.')
    expect(mailer.sent[1]!.text).not.toContain('nicht reserviert')
  })

  it('gives the operator a working link', async () => {
    const { deps, mailDeps, mailer, requests } = requestDeps()
    await submitRequest(deps, anna())
    await deliverMail(mailDeps, 'default')
    const link = /Bestätigen: (\S+)\?do=confirm/.exec(mailer.sent[1]!.text)?.[1]
    expect(link).toBe(manageUrl(requests.requests[0]!, mailDeps))
    expect(link!.startsWith('https://api.example.test/a/v1.request-1.')).toBe(true)
    const token = link!.split('/a/')[1]!
    expect(verifyManageToken(token, NOW, LINK_SECRET)).toBe('request-1')
    // Still valid after the appointment (to mark it as paid), but not forever.
    expect(verifyManageToken(token, wed(11) + 89 * DAY, LINK_SECRET)).toBe('request-1')
    expect(verifyManageToken(token, wed(11) + 90 * DAY, LINK_SECRET)).toBeNull()
  })

  it('sends the confirmation with address and calendar entry', async () => {
    const { deps, mailDeps, mailer } = requestDeps()
    await submitRequest(deps, anna())
    await confirmRequest(deps, input)
    await deliverMail(mailDeps, 'default')
    const mail = mailer.sent.at(-1)!
    expect(mail.to).toBe('anna@example.test')
    expect(mail.subject).toBe(
      'Bestätigt: Einzelstunde am Mittwoch, 9. Dezember 2026, 10:00–11:00 Uhr',
    )
    expect(mail.text).toContain('Studio Mojo, Musterstrasse 1, 6300 Zug')
    expect(mail.text).toContain('kostenlos bis 24 Stunden vor dem Termin')
    expect(mail.attachments).toHaveLength(1)
    const ics = mail.attachments![0]!
    expect(ics.filename).toBe('termin.ics')
    expect(ics.contentType).toContain('text/calendar')
    for (const line of [
      'BEGIN:VCALENDAR',
      'UID:A-TEST1@api.example.test',
      'DTSTART:20261209T090000Z',
      'DTEND:20261209T100000Z',
      'LOCATION:Studio Mojo\\, Musterstrasse 1\\, 6300 Zug',
      'END:VCALENDAR',
    ]) {
      expect(ics.content).toContain(line)
    }
  })

  it('copes with a studio without an address and with payment through the studio', async () => {
    const config = tenantConfig()
    config.locations[1]!.studios[0]!.paymentRoute = 'via_studio'
    const { deps, mailDeps, mailer } = requestDeps({ config })
    await submitRequest(deps, anna({ location: 'zuerich', start: wed(14) }))
    await confirmRequest(deps, input)
    await deliverMail(mailDeps, 'default')
    const text = mailer.sent.at(-1)!.text
    expect(text).toContain('Ort:            Studio xoxo')
    expect(text).toContain('Die genaue Adresse teile ich dir separat mit.')
    expect(text).toContain('Die Bezahlung erfolgt direkt über das Studio.')
  })

  it('sends the refusal with the optional message and a link to the form', async () => {
    const { deps, mailDeps, mailer } = requestDeps()
    await submitRequest(deps, anna())
    await declineRequest(deps, { ...input, reason: 'Das Studio ist leider ausgebucht.' })
    await deliverMail(mailDeps, 'default')
    const mail = mailer.sent.at(-1)!
    expect(mail.subject).toBe('Deine Anfrage A-TEST1')
    expect(mail.text).toContain('Leider kann ich den gewünschten Termin nicht bestätigen')
    expect(mail.text).toContain('Das Studio ist leider ausgebucht.')
    expect(mail.text).toContain('https://www.example.test/termin')
  })

  it('tells the customer when a request has expired', async () => {
    const { deps, mailDeps, mailer, clock } = requestDeps()
    await submitRequest(deps, anna())
    clock.now = NOW + 24 * HOUR
    await expireRequests(deps, 'default')
    await deliverMail(mailDeps, 'default')
    const mail = mailer.sent.at(-1)!
    expect(mail.subject).toBe('Deine Anfrage A-TEST1 ist verfallen')
    expect(mail.to).toBe('anna@example.test')
  })

  it('sends nothing on a double submission', async () => {
    const { deps, requests } = requestDeps()
    await submitRequest(deps, anna())
    await submitRequest(deps, anna())
    expect(requests.outbox).toHaveLength(2)
  })
})

describe('deliverMail: failures', () => {
  it('retries with growing pauses and gives up in the end', async () => {
    const { deps, mailDeps, mailer, requests, clock } = requestDeps()
    await submitRequest(deps, anna())
    mailer.failure = Object.assign(new Error('connect to smtp.secret.example.test failed'), {
      code: 'ECONNECTION',
    })

    expect(await deliverMail(mailDeps, 'default')).toEqual({
      sent: 0,
      retrying: 2,
      dropped: 0,
      givenUp: [],
    })
    expect(requests.outbox[0]).toMatchObject({
      status: 'pending',
      attempts: 1,
      nextAttemptAt: NOW + MINUTE,
      lastError: 'ECONNECTION',
    })
    // Not due yet.
    expect(await deliverMail(mailDeps, 'default')).toEqual({
      sent: 0,
      retrying: 0,
      dropped: 0,
      givenUp: [],
    })

    const pauses = [MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR, 6 * HOUR, DAY]
    for (const [attempt, pause] of pauses.entries()) {
      expect(requests.outbox[0]?.attempts).toBe(attempt + 1)
      clock.now += pause
      await deliverMail(mailDeps, 'default')
    }
    expect(requests.outbox.map((m) => m.status)).toEqual(['failed', 'failed'])
    expect(JSON.stringify(requests.outbox)).not.toContain('secret')
  })

  it('delivers once the mail server works again', async () => {
    const { deps, mailDeps, mailer, clock } = requestDeps()
    await submitRequest(deps, anna())
    mailer.failure = new Error('down')
    await deliverMail(mailDeps, 'default')
    mailer.failure = null
    clock.now += MINUTE
    expect(await deliverMail(mailDeps, 'default')).toEqual({
      sent: 2,
      retrying: 0,
      dropped: 0,
      givenUp: [],
    })
    expect(mailer.sent).toHaveLength(2)
  })

  it('drops e-mails to a customer whose address has been removed', async () => {
    const { deps, mailDeps, mailer, requests, clock } = requestDeps()
    await submitRequest(deps, anna())
    await deliverMail(mailDeps, 'default')
    await declineRequest(deps, input)
    clock.now = NOW + 61 * DAY
    await applyRetention(deps, 'default')
    expect(await deliverMail(mailDeps, 'default')).toEqual({
      sent: 0,
      retrying: 0,
      dropped: 1,
      givenUp: [],
    })
    expect(requests.outbox.at(-1)).toMatchObject({ status: 'failed', lastError: 'NO_RECIPIENT' })
    expect(mailer.sent).toHaveLength(2)
  })
})

describe('createMailPump', () => {
  it('never runs two deliveries at once and catches up after a kick', async () => {
    const { deps, mailDeps, mailer } = requestDeps()
    const reports: unknown[] = []
    const pump = createMailPump(mailDeps, 'default', (r) => reports.push(r))
    await submitRequest(deps, anna())
    pump.kick()
    pump.kick()
    pump.kick()
    await pump.idle()
    expect(mailer.sent).toHaveLength(2)
    expect(reports).toHaveLength(2)

    await submitRequest(deps, anna({ email: 'ben@example.test', start: wed(11) }))
    pump.kick()
    await pump.idle()
    expect(mailer.sent).toHaveLength(4)
  })

  it('reports an unexpected error instead of throwing', async () => {
    const { mailDeps } = requestDeps()
    const reports: unknown[] = []
    const pump = createMailPump(
      {
        ...mailDeps,
        repository: {
          loadTenantConfig: async () => {
            throw new Error('database is down')
          },
          loadCommitments: async () => [],
        },
      },
      'default',
      (r) => reports.push(r),
    )
    pump.kick()
    await pump.idle()
    expect(reports).toEqual(['error'])
  })
})

describe('loadEnv (e-mail settings)', () => {
  const base = { DATABASE_URL: 'postgres://localhost/test' }
  const smtp = {
    ...base,
    MAIL_TRANSPORT: 'smtp',
    SMTP_URL: 'smtps://user:pass@smtp.example.test:465',
    MAIL_FROM: 'Studio <termine@example.test>',
    OPERATOR_EMAIL: 'trainerin@example.test',
    PUBLIC_API_URL: 'https://api.example.test',
    LINK_SIGNING_SECRET: LINK_SECRET,
  }

  it('defaults to printing e-mails only', () => {
    expect(loadEnv(base).MAIL_TRANSPORT).toBe('log')
    expect(loadEnv({ ...base, MAIL_TRANSPORT: 'sendgrid' }).MAIL_TRANSPORT).toBe('log')
  })

  it('accepts a complete SMTP configuration', () => {
    expect(loadEnv(smtp)).toMatchObject({
      MAIL_TRANSPORT: 'smtp',
      OPERATOR_EMAIL: smtp.OPERATOR_EMAIL,
    })
  })

  it.each(['SMTP_URL', 'MAIL_FROM', 'OPERATOR_EMAIL', 'PUBLIC_API_URL', 'LINK_SIGNING_SECRET'])(
    'refuses to start with SMTP but without %s',
    (name) => {
      expect(() => loadEnv({ ...smtp, [name]: '' })).toThrow(name)
    },
  )

  it('refuses a short link secret and invalid addresses', () => {
    expect(() => loadEnv({ ...base, LINK_SIGNING_SECRET: 'short' })).toThrow()
    expect(() => loadEnv({ ...base, OPERATOR_EMAIL: 'not-an-address' })).toThrow()
    expect(() => loadEnv({ ...base, PUBLIC_API_URL: 'api.example.test' })).toThrow()
  })
})

describe('languages', () => {
  it('writes to the customer in English by default, to the operator in her language', async () => {
    const { deps, mailDeps, mailer, requests } = requestDeps()
    await submitRequest(deps, anna({ locale: 'en', message: 'Back pain' }))
    await confirmRequest(deps, input)
    await deliverMail(mailDeps, 'default')
    const [received, operator, confirmed] = mailer.sent

    expect(received!.subject).toBe('Your request A-TEST1 has been received')
    expect(received!.text).toBe(
      [
        'Hello Anna Muster',
        '',
        'Thank you for your request. I have received it, but it is not confirmed yet.',
        '',
        '  Offer:           Private session (60 min)',
        '  Date:            Wednesday, 9 December 2026, 10:00–11:00',
        '  Location:        Zug (5 minutes on foot from Zug station)',
        '  Price:           CHF 140.00',
        '  Request number:  A-TEST1',
        '',
        'I will get back to you by Tuesday, 8 December 2026, 08:00.',
        'The appointment is only fixed once I confirm it; until then the time may still be given to someone else.',
        'You will receive the exact address with the confirmation.',
        '',
        `If you no longer need the appointment, you can withdraw the request here: ${customerUrl(requests.requests[0]!, mailDeps)}`,
        '',
        'Kind regards',
        'Pilates Beispiel',
      ].join('\n'),
    )
    // No German left in an English e-mail.
    expect(received!.text + confirmed!.text).not.toMatch(/Anfrage|Termin|Uhr|Einzelstunde|Grüsse/)

    expect(confirmed!.subject).toBe(
      'Confirmed: Private session on Wednesday, 9 December 2026, 10:00–11:00',
    )
    expect(confirmed!.text).toContain('Your appointment is confirmed.')
    expect(confirmed!.text).toContain('Studio Mojo, Musterstrasse 1, 6300 Zug')
    expect(confirmed!.attachments![0]!.content).toContain(
      'SUMMARY:Private session – Pilates Beispiel',
    )

    // The operator of this tenant reads German, and learns which language the customer used.
    expect(operator!.subject).toContain('Neue Anfrage A-TEST1: Einzelstunde, Zug')
    expect(operator!.text).toContain('Sprache der Anfrage: English.')
    expect(operator!.text).not.toContain('KI-Assistenten')
    expect(operator!.text).toContain('Back pain')
  })

  it("writes refusal and expiry notice in the customer's language", async () => {
    const { deps, mailDeps, mailer, clock } = requestDeps()
    await submitRequest(deps, anna({ locale: 'en' }))
    await submitRequest(deps, anna({ locale: 'en', email: 'ben@example.test', start: wed(11) }))
    await declineRequest(deps, { ...input, reason: 'Fully booked that day.' })
    clock.now = NOW + 24 * HOUR
    await expireRequests(deps, 'default')
    await deliverMail(mailDeps, 'default')
    const declined = mailer.sent.find((m) => m.subject === 'Your request A-TEST1')
    expect(declined?.text).toContain('Unfortunately I cannot confirm the requested appointment')
    expect(declined?.text).toContain('Fully booked that day.')
    expect(declined?.text).toContain('You can make a new request at any time here:')
    const expired = mailer.sent.find((m) => m.subject === 'Your request A-TEST2 has expired')
    expect(expired?.text).toContain('could not be confirmed in time')
  })

  it('writes to an English-speaking operator in English', async () => {
    const config = tenantConfig()
    config.operatorLocale = 'en'
    const { deps, mailDeps, mailer } = requestDeps({ config })
    await submitRequest(deps, anna())
    await deliverMail(mailDeps, 'default')
    const operator = mailer.sent[1]!
    expect(operator.subject).toBe(
      'New request A-TEST1: Private session, Zug, Wednesday, 9 December 2026, 10:00–11:00',
    )
    for (const expected of [
      'New request through the form.',
      'Language of the request: Deutsch.',
      'Intended studio: Studio Mojo, Raum 1',
      'Please book the studio first, then confirm.',
      'Confirm: https://api.example.test/a/',
      'Decline: https://api.example.test/a/',
    ]) {
      expect(operator.text).toContain(expected)
    }
    // The customer chose German and gets German.
    expect(mailer.sent[0]!.subject).toBe('Deine Anfrage A-TEST1 ist eingegangen')
  })

  it('formats dates per language', () => {
    expect(formatAppointment(wed(10), wed(11, 30), TZ, 'en')).toBe(
      'Wednesday, 9 December 2026, 10:00–11:30',
    )
    expect(formatDeadline(zh(2026, 7, 1, 8), TZ, 'en')).toBe('Wednesday, 1 July 2026, 08:00')
  })
})

describe('requests sent by an AI assistant', () => {
  it('tells the operator, in her e-mail and on her page, but not the customer', async () => {
    const { deps, mailDeps, mailer, requests } = requestDeps()
    await submitRequest(deps, anna({ submittedBy: 'assistant' }))
    expect(requests.requests[0]?.submittedBy).toBe('assistant')
    await deliverMail(mailDeps, 'default')
    const [customer, operator] = mailer.sent
    expect(operator!.text).toContain(
      'Gesendet von einem KI-Assistenten im Auftrag des Kunden (laut eigener Angabe des Assistenten).',
    )
    expect(customer!.text).not.toContain('Assistent')
  })
})
