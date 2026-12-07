import { DAY } from '@studio-booking/core'
import type { FeedSnapshot } from '@studio-booking/core'
import ICAL from 'ical.js'
import { describe, expect, it } from 'vitest'
import { InMemoryCatalogRepository } from '../src/admin/in-memory-catalog'
import { InMemoryAdminRepository } from '../src/admin/in-memory-repository'
import type { AdminSettings } from '../src/admin/repository'
import { createApp } from '../src/app'
import { signManageToken } from '../src/links/tokens'
import { deliverMail } from '../src/mail/delivery'
import { InMemoryMailer } from '../src/mail/mailer'
import { cancelRequest, confirmRequest, submitRequest } from '../src/requests/service'
import { getSlots } from '../src/slots/service'
import { defaultFeeds, fresh, iv, wed, zh } from './fixtures'
import { LINK_SECRET, MAIL_SETTINGS, anna, requestDeps } from './requests.fixtures'

function setup(feeds: Record<string, FeedSnapshot> = defaultFeeds()) {
  const context = requestDeps({ feeds })
  const settings = {
    operatorLocale: 'de',
    availabilityMode: 'calendars',
    calendarFeedId: null,
  } as AdminSettings
  const admin = new InMemoryAdminRepository('tenant-1', settings)
  const loginMailer = new InMemoryMailer()
  const app = createApp({
    ...context.deps,
    tenantSlug: 'default',
    corsOrigins: ['https://example.test'],
    mail: MAIL_SETTINGS,
    linkSecret: LINK_SECRET,
    admin: {
      repository: admin,
      catalog: new InMemoryCatalogRepository(context.config),
      paymentSettings: context.paymentSettings,
      mailer: loginMailer,
    },
  })
  let cookie = ''
  const get = (path: string) => app.request(path, cookie ? { headers: { cookie } } : {})
  const post = (path: string, fields: Record<string, string> = {}) =>
    app.request(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        ...(cookie ? { cookie } : {}),
      },
      body: new URLSearchParams(fields).toString(),
    })
  const login = async () => {
    await post('/admin/login')
    const link = new URL(/https:\/\/\S+/.exec(loginMailer.sent.at(-1)!.text)![0]).pathname
    cookie = (await post(link)).headers.get('set-cookie')!.split(';')[0]!
  }
  /** Everything queued goes out; returns what was sent since the last call. */
  let seen = 0
  const delivered = async () => {
    await deliverMail(context.mailDeps, 'default')
    const sent = context.mailer.sent.slice(seen)
    seen = context.mailer.sent.length
    return sent
  }
  /** As a calendar app comes: without the session cookie. */
  const anonymous = (path: string) => app.request(path)
  return { ...context, admin, get, anonymous, post, login, delivered }
}

/** The form as the operator sends it for Wednesday 10:00 in Zug, room 1. */
const booking = (overrides: Record<string, string> = {}) => ({
  offer: 'einzelstunde',
  location: 'zug',
  start: new Date(wed(10)).toISOString(),
  studio: 'mojo',
  room: 'mojo-1',
  name: 'Carla Kundin',
  email: 'carla@example.test',
  phone: '',
  locale: 'de',
  note: '',
  ...overrides,
})

describe('booking for a customer', () => {
  it('needs the login', async () => {
    const { get, post, requests } = setup()
    expect((await get('/admin/book')).headers.get('location')).toBe('/admin/login')
    expect((await post('/admin/book/new', booking())).headers.get('location')).toBe('/admin/login')
    expect(requests.requests).toHaveLength(0)
  })

  it('offers every offer, also one the form does not show', async () => {
    const { get, login } = setup()
    await login()
    const text = await (await get('/admin/book')).text()
    expect(text).toContain('Einzelstunde (60 Min., CHF 140.00)')
    expect(text).toContain('Trainingsgruppe (60 Min., CHF 40.00) – nicht im Formular')
  })

  it('lists the free times of a week with the room that would be used', async () => {
    const { get, login } = setup()
    await login()
    const text = await (await get('/admin/book?offer=einzelstunde')).text()
    expect(text).toContain('Mittwoch, 9. Dezember 2026')
    const link = `/admin/book/new?offer=einzelstunde&amp;location=zug&amp;start=${encodeURIComponent(
      new Date(wed(10)).toISOString(),
    )}&amp;studio=mojo&amp;room=mojo-1`
    expect(text).toContain(link)
    expect(text).toContain('location=zuerich')
    // The week after has nothing.
    expect(await (await get('/admin/book?offer=einzelstunde&from=2026-12-14')).text()).toContain(
      'Keine freien Zeiten in dieser Woche.',
    )
  })

  it('ignores the lead time, which only exists to leave time for confirming', async () => {
    // Available today (Monday) from 08:30 to 12:00; it is 08:00.
    const { get, login, clock, deps } = setup({
      ...defaultFeeds(),
      'avail-zug': fresh([iv(zh(2026, 12, 7, 8, 30), zh(2026, 12, 7, 12))]),
    })
    await login()
    const forCustomers = await getSlots(deps, { tenantSlug: 'default', offer: 'einzelstunde' })
    expect(forCustomers.slots.filter((s) => s.location === 'zug')).toHaveLength(0)
    const text = await (await get('/admin/book?offer=einzelstunde')).text()
    expect(text).toContain('Montag, 7. Dezember 2026')
    expect(text).toContain('>08:30<')
    // But never a time that has already begun.
    clock.now = zh(2026, 12, 7, 8, 40)
    const later = await (await get('/admin/book?offer=einzelstunde')).text()
    expect(later).not.toContain('>08:30<')
    expect(later).toContain('>09:00<')
  })

  it('shows the chosen time with studio, room and portal before anything is booked', async () => {
    const { get, login, requests } = setup()
    await login()
    const text = await (await get(`/admin/book/new?${new URLSearchParams(booking())}`)).text()
    expect(text).toContain('Mittwoch, 9. Dezember 2026, 10:00–11:00 Uhr')
    expect(text).toContain('Studio Mojo, Raum 1')
    expect(text).toContain('https://portal.example.test/mojo')
    expect(text).toContain('Buche den Raum zuerst im System des Studios.')
    expect(requests.requests).toHaveLength(0)
  })

  it('confirms at once and sends the customer only the confirmation', async () => {
    const { post, login, requests, delivered, claim, deps } = setup()
    await login()
    const response = await post('/admin/book/new', booking({ note: 'Am Telefon vereinbart' }))
    expect(response.status).toBe(303)
    const stored = requests.requests[0]!
    expect(response.headers.get('location')).toBe(
      `/a/${signManageToken(stored.id, stored.endsAt + 90 * DAY, LINK_SECRET)}`,
    )
    expect(stored).toMatchObject({
      status: 'confirmed',
      submittedBy: 'operator',
      customerName: 'Carla Kundin',
      customerEmail: 'carla@example.test',
      customerPhone: null,
      message: 'Am Telefon vereinbart',
      locale: 'de',
      studioId: 'mojo',
      roomId: 'mojo-1',
      startsAt: wed(10),
      endsAt: wed(11),
      amountRappen: 14_000,
      expiresAt: null,
    })
    expect(claim()?.status).toBe('open')

    const mails = await delivered()
    expect(mails).toHaveLength(1)
    expect(mails[0]!.to).toBe('carla@example.test')
    expect(mails[0]!.text).toContain('Dein Termin ist bestätigt')
    expect(mails[0]!.text).not.toContain('Am Telefon vereinbart')
    expect(mails[0]!.attachments?.[0]?.filename).toBe('termin.ics')

    // The time is taken now, for customers and for the operator.
    const slots = await getSlots(deps, { tenantSlug: 'default', offer: 'einzelstunde' })
    expect(slots.slots.map((s) => s.localStart)).not.toContain('2026-12-09T10:00')
  })

  it('says on the page of the request that the operator entered it', async () => {
    const { post, get, login } = setup()
    await login()
    const page = (await post('/admin/book/new', booking())).headers.get('location')!
    expect(await (await get(page)).text()).toContain('dir, im Namen des Kunden')
  })

  it('lets the customer cancel like any other appointment', async () => {
    const { post, login, requests, deps, delivered } = setup()
    await login()
    await post('/admin/book/new', booking())
    await delivered()
    await cancelRequest(deps, { tenantSlug: 'default', requestId: 'request-1', by: 'customer' })
    expect(requests.requests[0]!.status).toBe('cancelled')
  })

  it('does not read the calendars again: the room is booked in the studio by then', async () => {
    const feeds = defaultFeeds()
    const { post, login, requests } = setup(feeds)
    await login()
    // The operator has just booked both rooms' 10:00 in the studio's system.
    feeds['feed-mojo-1'] = fresh([iv(wed(10), wed(11))])
    feeds['feed-mojo-2'] = fresh([iv(wed(10), wed(11))])
    expect((await post('/admin/book/new', booking())).status).toBe(303)
    expect(requests.requests[0]!.status).toBe('confirmed')
  })

  it('refuses a time that collides with a confirmed appointment, travel time included', async () => {
    const { post, login, requests, deps, delivered } = setup()
    await submitRequest(deps, anna({ location: 'zuerich', start: wed(14) }))
    await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-1' })
    await delivered()
    await login()

    // 11:30–12:30 in Zug leaves less than two hours to get to Zürich.
    const response = await post(
      '/admin/book/new',
      booking({ start: new Date(wed(11, 30)).toISOString() }),
    )
    expect(response.status).toBe(422)
    const text = await response.text()
    expect(text).toContain('Ein anderer bestätigter Termin steht im Weg')
    expect(text).toContain('value="Carla Kundin"')
    expect(requests.requests.filter((r) => r.status === 'confirmed')).toHaveLength(1)
    expect(await delivered()).toHaveLength(0)
  })

  it('refuses a time in the past, an unknown room or a location in preparation', async () => {
    const { post, login, requests, clock } = setup()
    await login()
    for (const fields of [{ room: 'xoxo-1' }, { location: 'bern' }, { offer: 'nope' }]) {
      const response = await post('/admin/book/new', booking(fields))
      expect(response.headers.get('location')).toBe('/admin/book')
    }
    clock.now = wed(10, 1)
    expect((await post('/admin/book/new', booking())).headers.get('location')).toBe('/admin/book')
    expect(requests.requests).toHaveLength(0)
  })

  it('asks again when name, e-mail or phone are not usable, keeping what was typed', async () => {
    const { post, login, requests } = setup()
    await login()
    const response = await post(
      '/admin/book/new',
      booking({ name: ' ', email: 'carla@', phone: 'abc' }),
    )
    expect(response.status).toBe(422)
    const text = await response.text()
    expect(text).toContain('Bitte gib den Namen ein.')
    expect(text).toContain('Bitte gib eine gültige E-Mail-Adresse ein.')
    expect(text).toContain('Bitte gib eine gültige Telefonnummer ein oder lass das Feld leer.')
    expect(text).toContain('value="carla@"')
    expect(requests.requests).toHaveLength(0)
  })

  it('writes the customer in the chosen language', async () => {
    const { post, login, delivered } = setup()
    await login()
    await post('/admin/book/new', booking({ locale: 'en', phone: '+41 79 111 22 33' }))
    const [mail] = await delivered()
    expect(mail!.text).toContain('Your appointment is confirmed')
  })

  it('escapes what was typed', async () => {
    const { post, login } = setup()
    await login()
    const response = await post(
      '/admin/book/new',
      booking({ name: '"><script>alert(1)</script>', email: 'x' }),
    )
    expect(await response.text()).not.toContain('<script>alert(1)')
  })
})

describe('appointments feed', () => {
  const feedPath = async (get: (path: string) => Response | Promise<Response>) => {
    const text = await (await get('/admin/requests')).text()
    const url = /value="(https:\/\/[^"]+\.ics)"/.exec(text)
    return url ? new URL(url[1]!).pathname : null
  }
  const events = (ics: string) =>
    new ICAL.Component(ICAL.parse(ics)).getAllSubcomponents('vevent').map((e) => new ICAL.Event(e))

  it('does not exist until the operator switches it on', async () => {
    const { get, login } = setup()
    await login()
    const text = await (await get('/admin/requests')).text()
    expect(text).toContain('Adresse erstellen')
    expect(await feedPath(get)).toBeNull()
  })

  it('lists the confirmed appointments without contact data', async () => {
    const { get, anonymous, post, login, deps } = setup()
    await submitRequest(deps, anna())
    await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-1' })
    await submitRequest(
      deps,
      anna({ name: 'Ben Offen', email: 'ben@example.test', start: wed(11) }),
    )
    await login()
    expect((await post('/admin/requests/feed')).headers.get('location')).toBe(
      '/admin/requests?feed=renewed',
    )

    const path = (await feedPath(get))!
    const response = await anonymous(path)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/calendar; charset=utf-8')
    const ics = await response.text()
    expect(ics).toContain('X-WR-CALNAME:Termine Pilates Beispiel')
    const [event, ...rest] = events(ics)
    expect(rest).toHaveLength(0)
    expect(event!.summary).toBe('Anna Muster – Einzelstunde')
    expect(event!.location).toBe('Studio Mojo, Musterstrasse 1, 6300 Zug')
    expect(event!.description).toBe('Anfrage A-TEST1, Zug, Raum: Raum 1')
    expect(event!.uid).toBe('A-TEST1@api.example.test')
    expect(event!.startDate.toJSDate().getTime()).toBe(wed(10))
    expect(event!.endDate.toJSDate().getTime()).toBe(wed(11))
    expect(ics).not.toContain('anna@example.test')
    expect(ics).not.toContain('+41 79')
  })

  it('drops cancelled appointments and those more than 30 days back', async () => {
    const { get, post, login, deps, clock } = setup()
    await submitRequest(deps, anna())
    await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-1' })
    await submitRequest(deps, anna({ location: 'zuerich', start: wed(15) }))
    await confirmRequest(deps, { tenantSlug: 'default', requestId: 'request-2' })
    await login()
    await post('/admin/requests/feed')
    const path = (await feedPath(get))!
    expect(events(await (await get(path)).text())).toHaveLength(2)

    await cancelRequest(deps, { tenantSlug: 'default', requestId: 'request-2', by: 'operator' })
    expect(events(await (await get(path)).text())).toHaveLength(1)

    clock.now = wed(11) + 29 * DAY
    expect(events(await (await get(path)).text())).toHaveLength(1)
    clock.now = wed(11) + 30 * DAY
    expect(events(await (await get(path)).text())).toHaveLength(0)
  })

  it('needs no login but the exact address; a new address revokes the old one', async () => {
    const { get, anonymous, post, login, requests } = setup()
    await login()
    await post('/admin/requests/feed')
    const first = (await feedPath(get))!
    expect((await anonymous(first)).status).toBe(200)
    expect((await anonymous(`${first.slice(0, -6)}x.ics`)).status).toBe(404)

    await post('/admin/requests/feed')
    const second = (await feedPath(get))!
    expect(second).not.toBe(first)
    expect((await anonymous(first)).status).toBe(404)
    expect((await anonymous(second)).status).toBe(200)

    expect((await post('/admin/requests/feed/off')).headers.get('location')).toBe(
      '/admin/requests?feed=off',
    )
    expect((await anonymous(second)).status).toBe(404)
    expect(await feedPath(get)).toBeNull()
    expect(requests.requests).toHaveLength(0)
  })

  it('does not accept a link of another kind', async () => {
    const { get, post, login, admin } = setup()
    await login()
    await post('/admin/requests/feed')
    const feedId = admin.settings.calendarFeedId!
    const other = signManageToken(feedId, Date.UTC(2100, 0, 1), LINK_SECRET)
    expect((await get(`/feed/${other}.ics`)).status).toBe(404)
  })

  it('cannot be switched on without the login', async () => {
    const { post, admin } = setup()
    await post('/admin/requests/feed')
    expect(admin.settings.calendarFeedId).toBeNull()
  })
})
