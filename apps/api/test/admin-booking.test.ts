import { DAY, HOUR } from '@studio-booking/core'
import type { FeedSnapshot } from '@studio-booking/core'
import ICAL from 'ical.js'
import { describe, expect, it } from 'vitest'
import { InMemoryCatalogRepository } from '../src/admin/in-memory-catalog'
import { InMemoryAdminRepository } from '../src/admin/in-memory-repository'
import type { AdminSettings } from '../src/admin/repository'
import { createApp } from '../src/app'
import { signManageToken } from '../src/links/tokens'
import { customerUrl, deliverMail } from '../src/mail/delivery'
import { InMemoryMailer } from '../src/mail/mailer'
import { qrBillDocument } from '../src/payment/qr-bill-method'
import { toPaymentContext } from '../src/requests/series'
import {
  bookForCustomer,
  cancelRequest,
  confirmRequest,
  submitRequest,
} from '../src/requests/service'
import { getSlots } from '../src/slots/service'
import { NOW, defaultFeeds, fresh, iv, wed, zh } from './fixtures'
import { LINK_SECRET, MAIL_SETTINGS, anna, requestDeps } from './requests.fixtures'

function setup(
  feeds: Record<string, FeedSnapshot> = defaultFeeds(),
  options: Parameters<typeof requestDeps>[0] = {},
) {
  const context = requestDeps({ feeds, ...options })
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
  const post = (path: string, fields: Record<string, string | string[]> = {}) =>
    app.request(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        ...(cookie ? { cookie } : {}),
      },
      body: query(fields),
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

/** Form fields as the browser sends them; a list repeats the field. */
const query = (fields: Record<string, string | string[]>) =>
  new URLSearchParams(
    Object.entries(fields).flatMap(([name, value]) =>
      [value].flat().map((v): [string, string] => [name, v]),
    ),
  ).toString()

/** A ticked time as it travels in the forms; by default Wednesday 10:00 in Zug, room 1. */
const slot = (start = wed(10), location = 'zug', studio = 'mojo', room = 'mojo-1') =>
  `${location}|${new Date(start).toISOString()}|${studio}|${room}`

/** The form as the operator sends it for Wednesday 10:00 in Zug, room 1. */
const booking = (overrides: Record<string, string | string[]> = {}) => ({
  offer: 'einzelstunde',
  slot: slot(),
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
    expect(text).toContain(`name="slot" value="${slot()}"`)
    expect(text).toContain(`value="${slot(wed(14), 'zuerich', 'xoxo', 'xoxo-1')}"`)
    expect(text).toContain('formaction="/admin/book/new"')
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
    expect(text).toContain(slot(zh(2026, 12, 7, 8, 30)))
    // But never a time that has already begun.
    clock.now = zh(2026, 12, 7, 8, 40)
    const later = await (await get('/admin/book?offer=einzelstunde')).text()
    expect(later).not.toContain(slot(zh(2026, 12, 7, 8, 30)))
    expect(later).toContain(slot(zh(2026, 12, 7, 9)))
  })

  it('shows the chosen time with studio, room and portal before anything is booked', async () => {
    const { get, login, requests } = setup()
    await login()
    const text = await (await get(`/admin/book/new?${query(booking())}`)).text()
    expect(text).toContain('Mittwoch, 9. Dezember 2026, 10:00–11:00 Uhr')
    expect(text).toContain('Studio Mojo, Raum 1')
    expect(text).toContain('https://portal.example.test/mojo')
    expect(text).toContain('Buche die Räume zuerst im System des Studios.')
    // What the operator asked to be reminded of when booking directly.
    expect(text).toContain('Die Liste der freien Zeiten ist eine Hilfe, keine Schranke')
    expect(text).toContain('erhält der Kunde trotzdem eine Zusage')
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
    const response = await post('/admin/book/new', booking({ slot: slot(wed(11, 30)) }))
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
    for (const fields of [
      { slot: slot(wed(10), 'zug', 'mojo', 'xoxo-1') },
      { slot: slot(wed(10), 'bern') },
      { offer: 'nope' },
      { slot: [] },
    ]) {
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

const PAYEE = {
  name: 'Pilates Beispiel',
  iban: 'CH58 0079 1123 0008 8901 2',
  street: 'Musterweg',
  buildingNumber: '7',
  postalCode: '6300',
  city: 'Zug',
  country: 'CH',
  vat: null,
}

describe('series', () => {
  /** Three Wednesdays at 10:00 in Zug. */
  const weekly = [wed(10), wed(10) + 7 * DAY, wed(10) + 14 * DAY]
  const series = () => booking({ slot: weekly.map((start) => slot(start)) })
  const id = (n: number) => ({ tenantSlug: 'default', requestId: `request-${n}` })
  const booked = async () => {
    const context = setup(defaultFeeds(), { payee: PAYEE })
    await context.login()
    const response = await context.post('/admin/book/new', series())
    await context.delivered()
    return { ...context, response }
  }

  it('keeps what was ticked in other weeks while paging through the weeks', async () => {
    const { get, login } = setup()
    await login()
    const other = slot(weekly[1])
    const text = await (
      await get(`/admin/book?${query({ offer: 'einzelstunde', slot: [slot(), other] })}`)
    ).text()
    expect(text).toContain(`name="slot" value="${slot()}" checked`)
    expect(text).toContain('Bereits gewählt in anderen Wochen')
    expect(text).toContain(`name="slot" value="${other}" checked`)
    expect(text).toContain('Mittwoch, 16. Dezember 2026, 10:00–11:00 Uhr')
  })

  it('asks for at least one time and shows a series before it is booked', async () => {
    const { get, login, requests } = setup()
    await login()
    const none = await get('/admin/book/new?offer=einzelstunde')
    expect(none.headers.get('location')).toBe('/admin/book?offer=einzelstunde&failed=none')
    expect(await (await get(none.headers.get('location')!)).text()).toContain(
      'Bitte kreuze mindestens eine Zeit an.',
    )

    const text = await (await get(`/admin/book/new?${query(series())}`)).text()
    expect(text).toContain('Termine (3)')
    expect(text).toContain('Mittwoch, 23. Dezember 2026, 10:00–11:00 Uhr')
    expect(text).toContain('CHF 420.00')
    expect(text).toContain('Diese Termine bilden eine Serie')
    expect(requests.requests).toHaveLength(0)
  })

  it('confirms all appointments at once, with one confirmation and one invoice', async () => {
    const context = setup(defaultFeeds(), { payee: PAYEE })
    const { post, login, requests, delivered, ledger, mailDeps } = context
    await login()
    const response = await post('/admin/book/new', series())
    expect(response.status).toBe(303)
    expect(requests.requests.map((r) => [r.status, r.seriesId, r.startsAt])).toEqual(
      weekly.map((start) => ['confirmed', 'request-1', start]),
    )
    // One claim for the whole series, kept under its first request.
    expect([...ledger.claims.keys()]).toEqual(['tenant-1:request-1'])

    const mails = await delivered()
    expect(mails).toHaveLength(1)
    const [mail] = mails
    expect(mail!.to).toBe('carla@example.test')
    expect(mail!.subject).toBe('Zusage: 3 Termine Einzelstunde')
    for (const day of ['9.', '16.', '23.']) {
      expect(mail!.text).toContain(`Mittwoch, ${day} Dezember 2026, 10:00–11:00 Uhr, Studio Mojo`)
    }
    for (const stored of requests.requests) {
      expect(mail!.text).toContain(customerUrl(stored, mailDeps))
    }
    expect(mail!.text).toContain('CHF 420.00')
    expect(mail!.text).toContain('Die QR-Rechnung über CHF 420.00')
    expect(mail!.text).toContain('mindestens 7 Tage vorher')
    expect(mail!.attachments!.map((a) => a.filename)).toEqual([
      'termine.ics',
      'qr-rechnung-A-TEST1.pdf',
    ])
    const events = new ICAL.Component(
      ICAL.parse(String(mail!.attachments![0]!.content)),
    ).getAllSubcomponents('vevent')
    expect(events).toHaveLength(3)
  })

  it('bills the series as a whole: every appointment listed, one total', async () => {
    const { requests, config, ledger } = await booked()
    const bill = qrBillDocument(PAYEE, {
      config,
      request: requests.requests[1]!,
      offer: config.offers[1]!,
      location: config.locations[0]!,
      now: NOW,
      series: requests.requests,
      claim: ledger.claims.get('tenant-1:request-1')!,
    })!
    expect(bill.filename).toBe('qr-rechnung-A-TEST1.pdf')
    expect(bill.document.data.amount).toBe(420)
    expect(bill.document.rows.filter(([label]) => label === 'Termin')).toHaveLength(3)
    expect(bill.document.rows).toContainEqual(['Angebot', '3 × Einzelstunde (60 Min.)'])
    expect(bill.document.rows).toContainEqual(['Preis', 'CHF 420.00'])
  })

  it('books none of the appointments if one of them collides', async () => {
    const { post, login, requests, deps, delivered, ledger } = setup()
    // Already booked: Zürich on the third Wednesday at 12:00 – too close to 10:00–11:00 in Zug.
    await bookForCustomer(deps, {
      tenantSlug: 'default',
      offer: 'einzelstunde',
      slots: [
        { location: 'zuerich', start: weekly[2]! + 2 * HOUR, studioId: 'xoxo', roomId: 'xoxo-1' },
      ],
      name: 'Ben Beispiel',
      email: 'ben@example.test',
      locale: 'de',
    })
    await delivered()
    await login()

    const response = await post('/admin/book/new', series())
    expect(response.status).toBe(422)
    expect(await response.text()).toContain('Es wurde nichts gebucht.')
    expect(requests.requests.filter((r) => r.status === 'confirmed').map((r) => r.id)).toEqual([
      'request-1',
    ])
    expect(requests.requests.every((r) => r.seriesId === null)).toBe(true)
    expect(await delivered()).toHaveLength(0)
    expect([...ledger.claims.keys()]).toEqual(['tenant-1:request-1'])
  })

  it('shows the series on the page of each appointment and marks it paid as a whole', async () => {
    const { response, get, post, deps, config, requests } = await booked()
    const page = response.headers.get('location')!
    const text = await (await get(page)).text()
    expect(text).toContain('Serie A-TEST1')
    expect(text).toContain('eine Rechnung über CHF 420.00')
    expect(text).toContain('Mittwoch, 16. Dezember 2026, 10:00–11:00 Uhr')

    await post(page, { action: 'paid' })
    for (const request of requests.requests) {
      const payment = toPaymentContext(config, request, requests.requests, NOW)!
      expect(await deps.payment.state(payment)).toBe('paid')
    }
  })

  it('makes up for an appointment cancelled in time instead of refunding it', async () => {
    const { get, post, deps, requests, delivered, ledger, clock } = await booked()
    // Nine days before the second appointment.
    await cancelRequest(deps, { ...id(2), by: 'customer' })
    expect(requests.requests[1]).toMatchObject({ status: 'cancelled', cancellationFee: false })
    expect(ledger.claims.get('tenant-1:request-1')?.status).toBe('open')
    const [toCustomer, toOperator] = await delivered()
    expect(toCustomer!.text).toContain('Der Termin geht nicht verloren')
    expect(toCustomer!.text).not.toContain('Es entstehen dir keine Kosten')
    expect(toOperator!.text).toContain('Der Termin ist nachzuholen')

    const overview = await (await get('/admin/requests')).text()
    expect(overview).toContain('Nachzuholen (1)')
    expect(overview).toContain('href="/admin/book?series=request-1"')
    const times = await (await get('/admin/book?series=request-1')).text()
    expect(times).toContain('Für die Serie A-TEST1 von Carla Kundin: noch 1 Termin(e) nachzuholen')

    const newTime = slot(wed(11) + 7 * DAY)
    const form = await (
      await get(`/admin/book/new?${query({ series: 'request-1', slot: newTime })}`)
    ).text()
    expect(form).toContain('Mittwoch, 16. Dezember 2026, 11:00–12:00 Uhr')
    const made = await post('/admin/book/new', { series: 'request-1', slot: newTime })
    expect(made.status).toBe(303)
    expect(requests.requests[3]).toMatchObject({
      status: 'confirmed',
      seriesId: 'request-1',
      seriesReplacement: true,
      customerEmail: 'carla@example.test',
      startsAt: wed(11) + 7 * DAY,
    })
    // Not billed again.
    expect([...ledger.claims.keys()]).toEqual(['tenant-1:request-1'])
    const [confirmation, ...rest] = await delivered()
    expect(rest).toHaveLength(0)
    expect(confirmation!.text).toContain('gehört zu deiner Serie A-TEST1')
    expect(confirmation!.attachments!.map((a) => a.filename)).toEqual(['termin.ics'])

    expect(await (await get('/admin/requests')).text()).not.toContain('Nachzuholen')
    // Nothing left to make up for: a second one is refused.
    clock.now += HOUR
    const again = await post('/admin/book/new', { series: 'request-1', slot: slot(wed(9)) })
    expect(again.status).toBe(422)
    expect(await again.text()).toContain('kein Termin (mehr) nachzuholen')
    expect(requests.requests).toHaveLength(4)
  })

  it('forfeits an appointment the customer cancels less than seven days before', async () => {
    const { get, deps, requests, delivered, ledger } = await booked()
    // Two days before the first appointment.
    await cancelRequest(deps, { ...id(1), by: 'customer' })
    expect(requests.requests[0]).toMatchObject({ status: 'cancelled', cancellationFee: true })
    expect(ledger.claims.get('tenant-1:request-1')?.status).toBe('open')
    const [toCustomer] = await delivered()
    expect(toCustomer!.text).toContain('weniger als 7 Tage vor dem Termin kam, verfällt er')
    expect(await (await get('/admin/requests')).text()).not.toContain('Nachzuholen')
  })

  it('tells the customer on their page what cancelling means for a series', async () => {
    const { anonymous, requests, mailDeps } = await booked()
    const page = async (n: number) =>
      (await anonymous(new URL(customerUrl(requests.requests[n]!, mailDeps)).pathname)).text()
    expect(await page(0)).toContain('Sagst du jetzt ab, verfällt er')
    const later = await page(1)
    expect(later).toContain('Dieser Termin gehört zur Serie A-TEST1 (total CHF 420.00')
    expect(later).toContain('Sagst du bis Mittwoch, 9. Dezember 2026, 10:00 Uhr ab')
    expect(later).toContain('Wir holen ihn zu einer anderen Zeit nach')
  })

  it('makes up for an appointment the operator cancels, whenever she does', async () => {
    const { get, deps, requests, delivered, ledger } = await booked()
    await cancelRequest(deps, { ...id(1), by: 'operator' })
    expect(requests.requests[0]).toMatchObject({ status: 'cancelled', cancellationFee: false })
    expect(ledger.claims.get('tenant-1:request-1')?.status).toBe('open')
    const [toCustomer] = await delivered()
    expect(toCustomer!.text).toContain('Der Termin geht nicht verloren')
    expect(await (await get('/admin/requests')).text()).toContain('Nachzuholen (1)')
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
