import { DAY, MINUTE } from '@studio-booking/core'
import { describe, expect, it } from 'vitest'
import { InMemoryCatalogRepository } from '../src/admin/in-memory-catalog'
import { InMemoryAdminRepository } from '../src/admin/in-memory-repository'
import type { AdminSettings } from '../src/admin/repository'
import { createApp } from '../src/app'
import { signCustomerToken, signManageToken } from '../src/links/tokens'
import { InMemoryMailer } from '../src/mail/mailer'
import type { PaymentSettings } from '../src/payment/settings'
import { defaultFeeds, fresh, tenantConfig } from './fixtures'
import { LINK_SECRET, MAIL_SETTINGS, requestDeps } from './requests.fixtures'

// Example account from the SIX implementation guidelines, not a real one.
const IBAN = 'CH58 0079 1123 0008 8901 2'
const FEED = 'https://calendar.example.test/private/secret-token-123/basic.ics'

function storedSettings(overrides: Partial<AdminSettings> = {}): AdminSettings {
  return {
    operatorLocale: 'de',
    privacyUrl: null,
    termsUrl: null,
    availabilityMode: 'calendars',
    pendingRequestsBlock: false,
    minLeadMinutes: 1440,
    horizonDays: 42,
    travelBufferMinutes: 120,
    requestExpiryHours: 24,
    expiryReminderHours: 4,
    freeCancellationHours: 24,
    seriesCancellationDays: 7,
    calendarFeedId: null,
    ...overrides,
  }
}

function setup(
  overrides: Partial<AdminSettings> = {},
  paymentSettings: Partial<PaymentSettings> = {},
) {
  const admin = new InMemoryAdminRepository('tenant-1', storedSettings(overrides))
  const context = requestDeps({
    config: tenantConfig(),
    feeds: { ...defaultFeeds(), 'feed-mojo-2': { ...fresh(), ok: false } },
    // As in production: the QR-bill takes its payee from the payment part's own settings.
    qrBill: true,
    paymentSettings,
  })
  /** What the payment part has stored. */
  const payment = () => context.paymentSettings.get('tenant-1')
  const mailer = new InMemoryMailer()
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
      mailer,
    },
  })
  let cookie = ''
  const get = (path: string) => app.request(path, cookie ? { headers: { cookie } } : {})
  const post = (
    path: string,
    fields: Record<string, string> = {},
    origin?: string,
    site?: string,
  ) =>
    app.request(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        ...(cookie ? { cookie } : {}),
        ...(origin ? { origin } : {}),
        ...(site ? { 'sec-fetch-site': site } : {}),
      },
      body: new URLSearchParams(fields).toString(),
    })
  /** Asks for a login link and returns its path, as found in the e-mail. */
  const loginLink = async () => {
    await post('/admin/login')
    const text = mailer.sent.at(-1)!.text
    return new URL(/https:\/\/\S+/.exec(text)![0]).pathname
  }
  const login = async () => {
    const response = await post(await loginLink())
    cookie = response.headers.get('set-cookie')!.split(';')[0]!
    return response
  }
  const useCookie = (value: string) => {
    cookie = value
  }
  return { ...context, admin, mailer, get, post, login, loginLink, useCookie, payment }
}

describe('login to the settings', () => {
  it('shows nothing and changes nothing without a session', async () => {
    const { get, post, admin } = setup()
    for (const path of ['/admin', '/admin/settings', '/admin/calendars', '/admin/calendars/x']) {
      const response = await get(path)
      expect(response.status).toBe(303)
      expect(response.headers.get('location')).toBe('/admin/login')
    }
    const response = await post('/admin/settings', { section: 'general', operatorLocale: 'en' })
    expect(response.headers.get('location')).toBe('/admin/login')
    expect(admin.settings.operatorLocale).toBe('de')
    expect((await post('/admin/calendars/x/delete')).headers.get('location')).toBe('/admin/login')
  })

  it('sends the link only to the operator; opening it does not log in, the button does', async () => {
    const { get, post, mailer, loginLink } = setup()
    const page = await (await get('/admin/login')).text()
    expect(page).toContain('trainerin@example.test')

    const link = await loginLink()
    expect(mailer.sent).toHaveLength(1)
    expect(mailer.sent[0]!.to).toBe('trainerin@example.test')
    expect(mailer.sent[0]!.subject).toBe('Anmeldelink für die Einstellungen')
    expect(link.startsWith('/admin/session/l1.default.')).toBe(true)

    // A mail scanner opening the link neither logs in nor uses the link up.
    const opened = await get(link)
    expect(opened.status).toBe(200)
    expect(opened.headers.get('set-cookie')).toBeNull()
    expect(await opened.text()).toContain('Anmelden')

    const response = await post(link)
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('/admin')
    const cookie = response.headers.get('set-cookie')!
    expect(cookie).toMatch(/^admin_session=s1\.default\./)
    for (const attribute of [
      'HttpOnly',
      'SameSite=Strict',
      'Path=/admin',
      'Secure',
      'Max-Age=604800',
    ]) {
      expect(cookie).toContain(attribute)
    }

    // The link works once.
    expect((await post(link)).status).toBe(404)
    expect((await get(link)).status).toBe(404)
  })

  it('refuses expired, forged and other kinds of links', async () => {
    const { get, post, loginLink, clock, useCookie } = setup()
    const link = await loginLink()
    clock.now += 15 * MINUTE
    expect((await post(link)).status).toBe(404)

    const fresh = await loginLink()
    expect((await post(`${fresh.slice(0, -1)}A`)).status).toBe(404)
    expect((await post(fresh.replace('l1.default.', 'l1.other.'))).status).toBe(404)
    // Links for single requests never open the settings, neither as login nor as session.
    for (const token of [
      signManageToken('default', clock.now + DAY, LINK_SECRET),
      signCustomerToken('default', clock.now + DAY, LINK_SECRET),
    ]) {
      expect((await post(`/admin/session/${token}`)).status).toBe(404)
      useCookie(`admin_session=${token}`)
      expect((await get('/admin')).headers.get('location')).toBe('/admin/login')
    }
  })

  it('ends the session after seven days and on logout', async () => {
    const { get, post, login, clock, useCookie } = setup()
    await login()
    expect((await get('/admin')).status).toBe(200)
    clock.now += 7 * DAY
    expect((await get('/admin')).headers.get('location')).toBe('/admin/login')

    await login()
    const out = await post('/admin/logout')
    expect(out.headers.get('location')).toBe('/admin/login')
    expect(out.headers.get('set-cookie')).toMatch(/^admin_session=;/)
    useCookie('')
    expect((await get('/admin')).status).toBe(303)
  })

  it('limits how often a link can be requested', async () => {
    const { post, mailer, clock } = setup()
    for (let i = 0; i < 3; i++) {
      expect((await post('/admin/login')).headers.get('location')).toBe('/admin/login?sent=1')
    }
    expect((await post('/admin/login')).headers.get('location')).toBe('/admin/login?failed=1')
    expect(mailer.sent).toHaveLength(3)
    clock.now += 15 * MINUTE
    expect((await post('/admin/login')).headers.get('location')).toBe('/admin/login?sent=1')
  })

  it('accepts forms only from this site', async () => {
    const { post, login, admin } = setup()
    await login()
    const fields = (operatorLocale: string) => ({
      section: 'general',
      operatorLocale,
      termsUrl: '',
      privacyUrl: '',
    })
    const refused = [
      post('/admin/settings', fields('en'), 'https://evil.example'),
      post('/admin/settings', fields('en'), 'https://evil.example', 'cross-site'),
      post('/admin/settings', fields('en'), 'null', 'cross-site'),
      post('/admin/settings', fields('en'), undefined, 'same-site'),
    ]
    for (const response of await Promise.all(refused)) expect(response.status).toBe(403)
    expect(admin.settings.operatorLocale).toBe('de')

    expect((await post('/admin/settings', fields('en'), 'https://api.example.test')).status).toBe(
      303,
    )
    expect(admin.settings.operatorLocale).toBe('en')
    // What a browser really sends from these pages: no referrer, hence `Origin: null`.
    expect((await post('/admin/settings', fields('de'), 'null', 'same-origin')).status).toBe(303)
    expect(admin.settings.operatorLocale).toBe('de')
  })

  it('never caches the pages', async () => {
    const { get, login } = setup()
    await login()
    const response = await get('/admin/settings')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'")
  })
})

describe('settings', () => {
  it('saves language and links and switches the language of the pages', async () => {
    const { get, post, login, admin } = setup()
    await login()
    expect(await (await get('/admin/settings')).text()).toContain('Sprache und Links')
    const response = await post('/admin/settings', {
      section: 'general',
      operatorLocale: 'en',
      termsUrl: ' https://www.example.test/agb ',
      privacyUrl: '',
    })
    expect(response.headers.get('location')).toBe('/admin/settings?saved=1')
    expect(admin.settings).toMatchObject({
      operatorLocale: 'en',
      termsUrl: 'https://www.example.test/agb',
      privacyUrl: null,
    })
    const page = await (await get('/admin/settings?saved=1')).text()
    expect(page).toContain('Saved.')
    expect(page).toContain('Language and links')
    expect(page).toContain('value="https://www.example.test/agb"')
  })

  it('shows what was typed again when something is wrong, and saves nothing', async () => {
    const { post, login, admin } = setup()
    await login()
    const response = await post('/admin/settings', {
      section: 'general',
      operatorLocale: 'de',
      termsUrl: 'agb "ohne" adresse',
      privacyUrl: 'ftp://example.test/x',
    })
    expect(response.status).toBe(422)
    const page = await response.text()
    expect(page).toContain('Nicht gespeichert')
    expect(page).toContain('Bitte gib eine vollständige Webadresse an (https://…).')
    expect(page).toContain('value="agb &quot;ohne&quot; adresse"')
    expect(admin.settings.termsUrl).toBeNull()
  })

  it('saves the payee of the QR-bill with VAT details', async () => {
    const { post, get, login, payment } = setup()
    await login()
    expect(await (await get('/admin')).text()).toContain('Bezahlung: nicht eingerichtet')
    const response = await post('/admin/settings', {
      section: 'payment',
      payeeName: 'Pilates Beispiel',
      payeeIban: 'ch58 0079 1123 0008 8901 2',
      payeeStreet: 'Musterweg',
      payeeBuildingNumber: '7',
      payeePostalCode: '6300',
      payeeCity: 'Zug',
      payeeCountry: 'ch',
      vatNumber: 'che123456789',
      vatRatePercent: '8,1 %',
    })
    expect(response.headers.get('location')).toBe('/admin/settings?saved=1')
    expect(await payment()).toMatchObject({
      payeeName: 'Pilates Beispiel',
      payeeIban: 'CH58 0079 1123 0008 8901 2',
      payeeCountry: 'CH',
      vatNumber: 'CHE-123.456.789 MWST',
      vatRateBasisPoints: 810,
    })
    // The payment method picks the payee up from there.
    expect(await (await get('/admin')).text()).toContain('Bezahlung: eingerichtet.')
  })

  it.each([
    ['a mistyped IBAN', { payeeIban: 'CH58 0079 1123 0008 8901 3' }, 'keine gültige IBAN'],
    ['a foreign IBAN', { payeeIban: 'DE89 3704 0044 0532 0130 00' }, 'keine gültige IBAN'],
    ['a missing town', { payeeCity: '' }, 'Bitte fülle dieses Feld aus.'],
    [
      'a VAT number in another form',
      { vatNumber: '123', vatRatePercent: '8.1' },
      'CHE-123.456.789',
    ],
    [
      'a VAT number without a rate',
      { vatNumber: 'CHE-123.456.789' },
      'Bitte fülle dieses Feld aus.',
    ],
    [
      'an impossible VAT rate',
      { vatNumber: 'CHE-123.456.789', vatRatePercent: '81' },
      'in Prozent',
    ],
  ])('refuses %s', async (_case, wrong, message) => {
    const { post, login, payment } = setup()
    await login()
    const response = await post('/admin/settings', {
      section: 'payment',
      payeeName: 'Pilates Beispiel',
      payeeIban: IBAN,
      payeePostalCode: '6300',
      payeeCity: 'Zug',
      ...wrong,
    })
    expect(response.status).toBe(422)
    expect(await response.text()).toContain(message)
    expect((await payment()).payeeName).toBeNull()
  })

  it('wants the account details before VAT details, and removes everything when emptied', async () => {
    const { post, login, payment } = setup({}, { payeeName: 'X', payeeIban: IBAN })
    await login()
    const vatOnly = await post('/admin/settings', {
      section: 'payment',
      vatNumber: 'CHE-123.456.789',
      vatRatePercent: '8.1',
    })
    expect(vatOnly.status).toBe(422)
    expect(await vatOnly.text()).toContain('braucht es zuerst die Kontoangaben')

    const emptied = await post('/admin/settings', { section: 'payment' })
    expect(emptied.status).toBe(303)
    expect(await payment()).toMatchObject({ payeeName: null, payeeIban: null, vatNumber: null })
  })

  it('lets the operator say which studios charge their customers themselves', async () => {
    const { post, get, login, payment } = setup()
    await login()
    const page = await (await get('/admin/settings')).text()
    expect(page).toContain('Studios, die dem Kunden selbst verrechnen')
    expect(page).toContain('Zürich – Studio xoxo')

    await post('/admin/settings', { section: 'payment', collects_xoxo: 'on', collects_nope: 'on' })
    expect((await payment()).studiosCollecting).toEqual(['xoxo'])
    expect(await (await get('/admin/settings')).text()).toMatch(/name="collects_xoxo"\s+checked/)
    // An unticked box is simply not sent.
    await post('/admin/settings', { section: 'payment' })
    expect((await payment()).studiosCollecting).toEqual([])
  })

  it('saves the rules, in hours where the form asks for hours', async () => {
    const { post, login, admin } = setup({ pendingRequestsBlock: true })
    await login()
    const rules = {
      section: 'rules',
      availabilityMode: 'unless_blocked',
      minLeadHours: '36',
      horizonDays: '28',
      travelBufferMinutes: '90',
      requestExpiryHours: '24',
      expiryReminderHours: '6',
      freeCancellationHours: '48',
      seriesCancellationDays: '10',
    }
    expect((await post('/admin/settings', rules)).status).toBe(303)
    expect(admin.settings).toMatchObject({
      availabilityMode: 'unless_blocked',
      // An unticked box is simply not sent.
      pendingRequestsBlock: false,
      minLeadMinutes: 2160,
      horizonDays: 28,
      travelBufferMinutes: 90,
      expiryReminderHours: 6,
      freeCancellationHours: 48,
      seriesCancellationDays: 10,
    })

    const late = await post('/admin/settings', { ...rules, expiryReminderHours: '24' })
    expect(late.status).toBe(422)
    expect(await late.text()).toContain('Die Erinnerung muss vor der Antwortfrist liegen')
    const nonsense = await post('/admin/settings', { ...rules, horizonDays: 'viele' })
    expect(await nonsense.text()).toContain('Bitte gib eine Zahl im erlaubten Bereich an.')
    expect(admin.settings.horizonDays).toBe(28)
  })
})

describe('calendars', () => {
  const room = { type: 'ical', externalRef: FEED, roomId: 'mojo-1', semantics: 'busy' }

  it('adds a room calendar and never shows its link in full again', async () => {
    const { post, get, login, admin } = setup()
    await login()
    const response = await post('/admin/calendars/new?role=room', room)
    expect(response.headers.get('location')).toBe('/admin/calendars?saved=1')
    expect(admin.sources).toMatchObject([
      {
        role: 'room',
        roomId: 'mojo-1',
        type: 'ical',
        externalRef: FEED,
        semantics: 'busy',
        options: { tentative: null, allDay: null, freeMarked: null, declined: null },
      },
    ])
    for (const path of ['/admin/calendars', `/admin/calendars/${admin.sources[0]!.id}`]) {
      const page = await (await get(path)).text()
      expect(page).toContain('calendar.example.test/…')
      expect(page).not.toContain('secret-token-123')
    }
    expect(await (await get('/admin/calendars')).text()).toContain('Zug – Studio Mojo – Raum 1')
  })

  it('keeps the stored link when the field is left empty, and replaces it otherwise', async () => {
    const { post, login, admin } = setup()
    await login()
    await post('/admin/calendars/new?role=room', room)
    const path = `/admin/calendars/${admin.sources[0]!.id}`
    await post(path, { ...room, externalRef: '', semantics: 'free', allDay: 'no' })
    expect(admin.sources[0]).toMatchObject({
      externalRef: FEED,
      semantics: 'free',
      options: { allDay: false, tentative: null },
    })
    await post(path, { ...room, externalRef: 'webcal://other.example.test/feed.ics' })
    expect(admin.sources[0]!.externalRef).toBe('https://other.example.test/feed.ics')
  })

  it('allows one calendar per room', async () => {
    const { post, login, admin } = setup()
    await login()
    await post('/admin/calendars/new?role=room', room)
    const second = await post('/admin/calendars/new?role=room', room)
    expect(second.status).toBe(422)
    const page = await second.text()
    expect(page).toContain('Dieser Raum hat schon einen Kalender.')
    expect(page).not.toContain('secret-token-123')
    expect(admin.sources).toHaveLength(1)
  })

  it.each([
    ['no link', { externalRef: '' }, 'Bitte fülle dieses Feld aus.'],
    [
      'a link without https',
      { externalRef: 'http://calendar.example.test/a.ics' },
      'vollständigen Link',
    ],
    ['something that is no link', { externalRef: 'mein kalender' }, 'vollständigen Link'],
    [
      'a Google ID with spaces',
      { type: 'google', externalRef: 'a b@group.calendar.google.com' },
      'ohne Leerzeichen',
    ],
    ['a room that does not exist', { roomId: 'nope' }, 'Bitte wähle eine der Möglichkeiten.'],
    ['an unknown choice', { tentative: 'maybe' }, 'Bitte wähle eine der Möglichkeiten.'],
  ])('refuses %s', async (_case, wrong, message) => {
    const { post, login, admin } = setup()
    await login()
    const response = await post('/admin/calendars/new?role=room', { ...room, ...wrong })
    expect(response.status).toBe(422)
    expect(await response.text()).toContain(message)
    expect(admin.sources).toHaveLength(0)
  })

  it('adds the trainer’s own calendars for one or all locations', async () => {
    const { post, get, login, admin } = setup()
    await login()
    const google = { type: 'google', externalRef: 'abcdef123@group.calendar.google.com' }
    await post('/admin/calendars/new?role=own_availability', { ...google, locationId: 'loc-zug' })
    await post('/admin/calendars/new?role=own_availability', { ...google, locationId: '' })
    // Release windows only exist for rooms; the trainer's own calendars ignore the field.
    await post('/admin/calendars/new?role=own_blocked', {
      ...google,
      semantics: 'free',
      roomId: 'mojo-1',
    })
    expect(admin.sources.map((s) => [s.role, s.locationId, s.roomId, s.semantics])).toEqual([
      ['own_availability', 'loc-zug', null, 'busy'],
      ['own_availability', null, null, 'busy'],
      ['own_blocked', null, null, 'busy'],
    ])
    const page = await (await get('/admin/calendars')).text()
    expect(page).toContain('Alle Standorte')
    expect(page).toContain('abcd…@group.calendar.google.com')
    expect((await post('/admin/calendars/new?role=nonsense', google)).headers.get('location')).toBe(
      '/admin/calendars',
    )
  })

  it('removes a calendar on the button only', async () => {
    const { post, get, login, admin } = setup()
    await login()
    await post('/admin/calendars/new?role=room', room)
    const id = admin.sources[0]!.id
    expect((await get(`/admin/calendars/${id}/delete`)).status).toBe(404)
    expect(admin.sources).toHaveLength(1)
    expect((await post(`/admin/calendars/${id}/delete`)).headers.get('location')).toBe(
      '/admin/calendars?deleted=1',
    )
    expect(admin.sources).toHaveLength(0)
    expect((await post(`/admin/calendars/${id}/delete`)).headers.get('location')).toBe(
      '/admin/calendars?missing=1',
    )
  })

  it('reads a calendar on request and says whether that worked', async () => {
    const { post, get, login } = setup()
    await login()
    expect((await post('/admin/calendars/feed-mojo-1/test')).headers.get('location')).toBe(
      '/admin/calendars?tested=ok&events=0',
    )
    expect((await post('/admin/calendars/feed-mojo-2/test')).headers.get('location')).toBe(
      '/admin/calendars?tested=failed',
    )
    expect((await post('/admin/calendars/nope/test')).headers.get('location')).toBe(
      '/admin/calendars?missing=1',
    )
    expect(await (await get('/admin/calendars?tested=failed')).text()).toContain(
      'Der Kalender konnte nicht gelesen werden.',
    )
  })
})

describe('overview', () => {
  it('lists what is still missing', async () => {
    const { get, post, login } = setup()
    await login()
    const page = await (await get('/admin')).text()
    for (const expected of [
      'Noch zu erledigen',
      'Bezahlung: nicht eingerichtet',
      'Kein Link zu den AGB.',
      'Räume ohne Kalender (gelten als belegt): Zug – Studio Mojo – Raum 1',
      'Kein «Verfügbar»-Kalender für: Zug, Zürich',
    ]) {
      expect(page).toContain(expected)
    }
    await post('/admin/calendars/new?role=own_availability', {
      type: 'google',
      externalRef: 'abc@group.calendar.google.com',
      locationId: '',
    })
    const after = await (await get('/admin')).text()
    expect(after).not.toContain('Kein «Verfügbar»-Kalender')
    expect(after).toContain('1 Kalender wurde(n) noch nie gelesen.')
  })
})
