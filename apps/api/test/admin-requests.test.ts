import { DAY, HOUR } from '@studio-booking/core'
import { describe, expect, it } from 'vitest'
import { InMemoryCatalogRepository } from '../src/admin/in-memory-catalog'
import { InMemoryAdminRepository } from '../src/admin/in-memory-repository'
import type { AdminSettings } from '../src/admin/repository'
import { createApp } from '../src/app'
import { manageUrl } from '../src/mail/delivery'
import { InMemoryMailer } from '../src/mail/mailer'
import { confirmRequest, markRequestPaid, submitRequest } from '../src/requests/service'
import { wed } from './fixtures'
import { LINK_SECRET, MAIL_SETTINGS, anna, requestDeps } from './requests.fixtures'

function setup() {
  const context = requestDeps()
  const settings = { operatorLocale: 'de', availabilityMode: 'calendars' } as AdminSettings
  const mailer = new InMemoryMailer()
  const app = createApp({
    ...context.deps,
    tenantSlug: 'default',
    corsOrigins: ['https://example.test'],
    mail: MAIL_SETTINGS,
    linkSecret: LINK_SECRET,
    admin: {
      repository: new InMemoryAdminRepository('tenant-1', settings),
      catalog: new InMemoryCatalogRepository(context.config),
      paymentSettings: context.paymentSettings,
      mailer,
    },
  })
  let cookie = ''
  const request = (path: string, method = 'GET') =>
    app.request(path, { method, headers: cookie ? { cookie } : {} })
  const login = async () => {
    await request('/admin/login', 'POST')
    const link = new URL(/https:\/\/\S+/.exec(mailer.sent.at(-1)!.text)![0]).pathname
    cookie = (await request(link, 'POST')).headers.get('set-cookie')!.split(';')[0]!
  }
  const page = async (path: string) => (await request(path)).text()
  /** The part of the overview under one heading. */
  const section = async (heading: string) => {
    const text = await page('/admin/requests')
    const start = text.indexOf(heading)
    if (start < 0) return null
    const end = text.indexOf('<h2>', start)
    return text.slice(start, end < 0 ? undefined : end)
  }
  return { ...context, request, login, page, section }
}

const id = (n: number) => ({ tenantSlug: 'default', requestId: `request-${n}` })

describe('overview of requests', () => {
  it('needs the login', async () => {
    const { request } = setup()
    expect((await request('/admin/requests')).headers.get('location')).toBe('/admin/login')
  })

  it('says so when there is nothing to do', async () => {
    const { login, page } = setup()
    await login()
    const text = await page('/admin/requests')
    expect(text).toContain('Es wartet nichts auf dich.')
    expect(text).toContain('Keine bestätigten Termine in Sicht.')
    expect(text).not.toContain('Noch nicht bezahlt')
  })

  it('lists what waits for the operator by deadline, with a link to each request', async () => {
    const { deps, mailDeps, requests, clock, login, section } = setup()
    await submitRequest(deps, anna({ start: wed(11) }))
    clock.now += HOUR
    await submitRequest(
      deps,
      anna({ name: 'Ben Beispiel', email: 'ben@example.test', start: wed(9) }),
    )
    await login()

    const waiting = (await section('Warten auf deine Antwort (2)'))!
    // Anna asked first, so her deadline is earlier – although Ben's appointment is.
    expect(waiting.indexOf('Anna Muster')).toBeLessThan(waiting.indexOf('Ben Beispiel'))
    expect(waiting).toContain('Mittwoch, 9. Dezember 2026, 11:00–12:00 Uhr')
    expect(waiting).toContain('Einzelstunde')
    expect(waiting).toContain('Zug, Studio Mojo')
    expect(waiting).toContain('A-TEST1')
    expect(waiting).toContain('CHF 140.00')
    expect(waiting).toContain('Antwort bis Dienstag, 8. Dezember 2026, 08:00 Uhr')
    for (const stored of requests.requests) {
      expect(waiting).toContain(`href="${new URL(manageUrl(stored, mailDeps)).pathname}"`)
    }
  })

  it('moves a confirmed request to the appointments ahead and shows whether it is paid', async () => {
    const { deps, login, section } = setup()
    await submitRequest(deps, anna())
    await confirmRequest(deps, id(1))
    await login()
    expect(await section('Warten auf deine Antwort (0)')).toContain('Es wartet nichts auf dich.')
    const upcoming = (await section('Kommende Termine (1)'))!
    expect(upcoming).toContain('Anna Muster')
    expect(upcoming).toContain('noch nicht bezahlt')

    await markRequestPaid(deps, id(1))
    expect(await section('Kommende Termine (1)')).toContain('bezahlt')
    expect(await section('Kommende Termine (1)')).not.toContain('noch nicht bezahlt')
  })

  it('keeps past appointments in view until they are paid', async () => {
    const { deps, clock, login, section } = setup()
    await submitRequest(deps, anna())
    await confirmRequest(deps, id(1))
    await login()
    clock.now = wed(11) + 3 * DAY
    expect(await section('Kommende Termine (0)')).toContain('Keine bestätigten Termine in Sicht.')
    expect(await section('Noch nicht bezahlt (1)')).toContain('Anna Muster')

    await markRequestPaid(deps, id(1))
    expect(await section('Noch nicht bezahlt')).toBeNull()
  })

  it('escapes what customers typed', async () => {
    const { deps, login, page } = setup()
    await submitRequest(deps, anna({ name: '<script>alert(1)</script>' }))
    await login()
    const text = await page('/admin/requests')
    expect(text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(text).not.toContain('<script>alert(1)')
  })
})

describe('warning before removing a studio or room', () => {
  it('counts the confirmed appointments that are still ahead there', async () => {
    const { deps, clock, login, page } = setup()
    await submitRequest(deps, anna())
    await submitRequest(deps, anna({ email: 'ben@example.test', start: wed(11) }))
    await login()
    const warning = 'Achtung: Hier stehen noch 1 bestätigte Termine bevor.'
    // An open request is no appointment yet.
    expect(await page('/admin/rooms/mojo-1/remove')).not.toContain('Achtung')

    await confirmRequest(deps, id(1))
    expect(await page('/admin/rooms/mojo-1/remove')).toContain(warning)
    expect(await page('/admin/studios/mojo/remove')).toContain(warning)
    expect(await page('/admin/rooms/mojo-2/remove')).not.toContain('Achtung')

    // Once the appointment is over, nothing stands in the way.
    clock.now = wed(11) + HOUR
    expect(await page('/admin/rooms/mojo-1/remove')).not.toContain('Achtung')
  })
})
