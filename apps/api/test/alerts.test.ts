import { DAY, MINUTE } from '@studio-booking/core'
import type { FeedSnapshot } from '@studio-booking/core'
import { describe, expect, it } from 'vitest'
import { InMemoryAdminRepository } from '../src/admin/in-memory-repository'
import type { AdminCalendarSource, AdminSettings } from '../src/admin/repository'
import {
  alertGivenUpMail,
  alertMissingPayment,
  checkCalendarHealth,
} from '../src/alerts/operator-alerts'
import type { AlertDeps } from '../src/alerts/operator-alerts'
import { InMemoryCalendarProvider } from '../src/calendar/in-memory'
import { deliverMail, manageUrl } from '../src/mail/delivery'
import { InMemoryMailer } from '../src/mail/mailer'
import { submitRequest } from '../src/requests/service'
import type { TenantConfig } from '../src/slots/repository'
import { NOW, defaultFeeds, fresh, tenantConfig } from './fixtures'
import { LINK_SECRET, MAIL_SETTINGS, anna, requestDeps } from './requests.fixtures'

const SECRET_REF = 'calendar-id-nobody-may-see@example.test'

function setup(
  feeds: Record<string, FeedSnapshot> = defaultFeeds(),
  config: TenantConfig = tenantConfig(),
) {
  const context = requestDeps({ config })
  const calendar = new InMemoryCalendarProvider(feeds)
  const admin = new InMemoryAdminRepository('tenant-1', {} as AdminSettings)
  // The sync status of the calendars the configuration uses.
  const ids = ['feed-mojo-1', 'feed-mojo-2', 'feed-xoxo-1', 'avail-zug', 'avail-zuerich', 'blocked']
  for (const id of ids) {
    admin.sources.push({
      id,
      externalRef: SECRET_REF,
      lastSyncedAt: null,
      lastSyncError: null,
      failureNotifiedAt: null,
    } as AdminCalendarSource)
  }
  const alertMailer = new InMemoryMailer()
  const alerts: AlertDeps = {
    ...context.deps,
    calendar,
    admin,
    mailer: alertMailer,
    mail: MAIL_SETTINGS,
    linkSecret: LINK_SECRET,
  }
  const status = (id: string) => admin.sources.find((s) => s.id === id)!
  return { ...context, alerts, calendar, admin, alertMailer, status }
}

const unreachable: FeedSnapshot = { ok: false, fetchedAt: null, events: [] }
const readAt = (fetchedAt: number): FeedSnapshot => ({ ok: true, fetchedAt, events: [] })

describe('alert: calendars that cannot be read', () => {
  it('stays silent while every calendar can be read', async () => {
    const { alerts, alertMailer } = setup()
    expect(await checkCalendarHealth(alerts, 'default')).toEqual({
      unreadable: 0,
      alerted: 0,
      recovered: 0,
    })
    expect(alertMailer.sent).toHaveLength(0)
  })

  it('tells the operator once, names the calendars and never their link or ID', async () => {
    const { alerts, alertMailer, status, clock } = setup({
      ...defaultFeeds(),
      'feed-mojo-2': unreachable,
      // Read successfully, but too long ago: the slot calculation ignores it as well.
      'avail-zug': readAt(NOW - 61 * MINUTE),
    })
    status('feed-mojo-2').lastSyncError = 'http: HTTP 404'

    expect(await checkCalendarHealth(alerts, 'default')).toEqual({
      unreadable: 2,
      alerted: 2,
      recovered: 0,
    })
    expect(alertMailer.sent).toHaveLength(1)
    const mail = alertMailer.sent[0]!
    expect(mail.to).toBe('trainerin@example.test')
    expect(mail.subject).toBe('2 Kalender sind nicht lesbar')
    expect(mail.text).toBe(
      [
        'Diese Kalender können zurzeit nicht gelesen werden (kein erfolgreicher Abruf in der letzten Stunde). Solange gilt der Raum als belegt (bzw. deine Verfügbarkeit als unbekannt), Kunden sehen also weniger oder keine freien Zeiten:',
        '',
        '- Zug – Studio Mojo – Raum 2 (http: HTTP 404)',
        '- «Verfügbar»-Kalender (Zug) (keine Angabe)',
        '',
        'Prüfen und «Jetzt lesen» kannst du hier: https://api.example.test/admin/calendars',
      ].join('\n'),
    )
    expect(mail.text).not.toContain(SECRET_REF)
    expect(status('feed-mojo-2').failureNotifiedAt).toBe(NOW)

    // Still broken five minutes later: no second message.
    clock.now += 5 * MINUTE
    expect(await checkCalendarHealth(alerts, 'default')).toMatchObject({
      unreadable: 2,
      alerted: 0,
    })
    expect(alertMailer.sent).toHaveLength(1)
  })

  it('does not alert for a calendar read less than an hour ago', async () => {
    const { alerts, alertMailer } = setup({
      ...defaultFeeds(),
      'feed-mojo-1': readAt(NOW - 59 * MINUTE),
    })
    expect(await checkCalendarHealth(alerts, 'default')).toMatchObject({ unreadable: 0 })
    expect(alertMailer.sent).toHaveLength(0)
  })

  it('reports a calendar again when it breaks after working in between', async () => {
    const { alerts, alertMailer, calendar, status, clock } = setup({
      ...defaultFeeds(),
      blocked: unreachable,
    })
    await checkCalendarHealth(alerts, 'default')
    expect(alertMailer.sent.map((m) => m.subject)).toEqual(['Ein Kalender ist nicht lesbar'])
    expect(alertMailer.sent[0]!.text).toContain('- «Blockiert»-Kalender (keine Angabe)')

    clock.now += 5 * MINUTE
    calendar.set('blocked', readAt(clock.now))
    expect(await checkCalendarHealth(alerts, 'default')).toEqual({
      unreadable: 0,
      alerted: 0,
      recovered: 1,
    })
    expect(status('blocked').failureNotifiedAt).toBeNull()

    clock.now += DAY
    calendar.set('blocked', unreachable)
    for (const id of ['feed-mojo-1', 'feed-mojo-2', 'feed-xoxo-1', 'avail-zug', 'avail-zuerich']) {
      calendar.set(id, readAt(clock.now))
    }
    expect(await checkCalendarHealth(alerts, 'default')).toMatchObject({
      unreadable: 1,
      alerted: 1,
    })
    expect(alertMailer.sent).toHaveLength(2)
  })

  it('tries again when the message itself could not be sent', async () => {
    const { alerts, calendar, alertMailer, status, clock } = setup({
      ...defaultFeeds(),
      blocked: unreachable,
    })
    alertMailer.failure = new Error('smtp down')
    expect(await checkCalendarHealth(alerts, 'default')).toMatchObject({
      unreadable: 1,
      alerted: 0,
    })
    expect(status('blocked').failureNotifiedAt).toBeNull()

    alertMailer.failure = null
    clock.now += 5 * MINUTE
    for (const id of ['feed-mojo-1', 'feed-mojo-2', 'feed-xoxo-1', 'avail-zug', 'avail-zuerich']) {
      calendar.set(id, readAt(clock.now))
    }
    expect(await checkCalendarHealth(alerts, 'default')).toMatchObject({ alerted: 1 })
    expect(alertMailer.sent).toHaveLength(1)
  })

  it('names a calendar that applies to every location once, and writes English if asked', async () => {
    const config = { ...tenantConfig(), operatorLocale: 'en' as const }
    const shared = config.locations[0]!.availabilitySources[0]!
    for (const location of config.locations) location.availabilitySources = [shared]
    const { alerts, alertMailer } = setup({ ...defaultFeeds(), [shared.id]: unreachable }, config)
    await checkCalendarHealth(alerts, 'default')
    expect(alertMailer.sent[0]!.subject).toBe('A calendar cannot be read')
    expect(alertMailer.sent[0]!.text).toContain(
      '- «Available» calendar (all locations) (no details)',
    )
    expect(alertMailer.sent[0]!.text).toContain(
      '«Read now» here: https://api.example.test/admin/calendars',
    )
  })

  it('counts a provider that throws as unreadable', async () => {
    const { alerts, alertMailer } = setup()
    alerts.calendar = {
      getFeed: async (source) => {
        if (source.id === 'feed-xoxo-1') throw new Error('boom')
        return fresh()
      },
    }
    expect(await checkCalendarHealth(alerts, 'default')).toMatchObject({
      unreadable: 1,
      alerted: 1,
    })
    expect(alertMailer.sent[0]!.text).toContain('- Zürich – Studio xoxo – Raum 1')
  })
})

describe('alert: e-mails that were given up', () => {
  it('reports them with the request number and link, without personal data', async () => {
    const { deps, alerts, mailDeps, mailer, clock, requests, alertMailer } = setup()
    await submitRequest(deps, anna())
    mailer.failure = Object.assign(new Error('rejected'), { code: 'EENVELOPE', responseCode: 550 })
    const givenUp = []
    // First attempt plus six retries, each after its waiting time.
    for (let attempt = 0; attempt < 7; attempt++) {
      givenUp.push(...(await deliverMail(mailDeps, 'default')).givenUp)
      clock.now += 2 * DAY
    }
    expect(givenUp).toEqual([
      { requestId: 'request-1', kind: 'request_received_customer' },
      { requestId: 'request-1', kind: 'request_received_operator' },
    ])

    expect(await alertGivenUpMail(alerts, 'default', givenUp)).toBe(2)
    const [first, second] = alertMailer.sent
    expect(first!.to).toBe('trainerin@example.test')
    expect(first!.subject).toBe('E-Mail nicht zustellbar: Anfrage A-TEST1')
    expect(first!.text).toBe(
      [
        'Eine E-Mail konnte trotz mehrerer Versuche nicht verschickt werden und wird nicht mehr versucht: Eingangsbestätigung an den Kunden.',
        '',
        `Die Anfrage: ${manageUrl(requests.requests[0]!, mailDeps)}`,
      ].join('\n'),
    )
    expect(second!.text).toContain('Benachrichtigung über eine neue Anfrage an dich')
    for (const mail of alertMailer.sent) expect(mail.text).not.toMatch(/Anna|anna@|\+41/)
  })

  it('reports nothing for e-mails that are merely retried or have no recipient any more', async () => {
    const { deps, alerts, mailDeps, mailer, alertMailer } = setup()
    await submitRequest(deps, anna())
    mailer.failure = new Error('temporary')
    const result = await deliverMail(mailDeps, 'default')
    expect(result).toMatchObject({ retrying: 2, givenUp: [] })
    expect(await alertGivenUpMail(alerts, 'default', result.givenUp)).toBe(0)
    expect(alertMailer.sent).toHaveLength(0)
  })

  it('survives when the alert cannot be sent either', async () => {
    const { deps, alerts, alertMailer } = setup()
    await submitRequest(deps, anna())
    alertMailer.failure = new Error('smtp down')
    const items = [{ requestId: 'request-1', kind: 'request_confirmed_customer' as const }]
    expect(await alertGivenUpMail(alerts, 'default', items)).toBe(0)
    expect(await alertGivenUpMail(alerts, 'default', [{ ...items[0]!, requestId: 'gone' }])).toBe(0)
  })
})

describe('alert: payment details that could not be produced', () => {
  it('names the request and where to fix it', async () => {
    const { alerts, alertMailer } = setup()
    expect(await alertMissingPayment(alerts, 'default', 'A-TEST1')).toBe(true)
    expect(alertMailer.sent[0]).toEqual({
      to: 'trainerin@example.test',
      subject: 'Zahlungsinformationen fehlen: Anfrage A-TEST1',
      text: 'Eine E-Mail zur Anfrage A-TEST1 ging ohne Zahlungsinformationen hinaus (oder konnte gar nicht verschickt werden), weil diese nicht erzeugt werden konnten. In einer Zusage steht dem Kunden, dass die Zahlungsinformationen separat folgen. Bitte prüfe die Einstellungen zur Bezahlung: https://api.example.test/admin/settings',
    })
  })
})
