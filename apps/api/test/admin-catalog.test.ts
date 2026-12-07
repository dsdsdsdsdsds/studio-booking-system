import { describe, expect, it } from 'vitest'
import { offerSlug } from '../src/admin/catalog'
import { parsePeriods } from '../src/admin/catalog-forms'
import { InMemoryCatalogRepository } from '../src/admin/in-memory-catalog'
import { InMemoryAdminRepository } from '../src/admin/in-memory-repository'
import type { AdminSettings } from '../src/admin/repository'
import { createApp } from '../src/app'
import { InMemoryMailer } from '../src/mail/mailer'
import { LINK_SECRET, MAIL_SETTINGS, requestDeps } from './requests.fixtures'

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
      mailer,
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
    const link = new URL(/https:\/\/\S+/.exec(mailer.sent.at(-1)!.text)![0]).pathname
    cookie = (await post(link)).headers.get('set-cookie')!.split(';')[0]!
  }
  const text = async (path: string) => (await get(path)).text()
  const studio = (id: string) =>
    context.config.locations.flatMap((l) => l.studios).find((s) => s.id === id)
  return { ...context, app, get, post, login, text, studio }
}

const mojo = {
  name: 'Studio Mojo',
  address: 'Musterstrasse 1, 6300 Zug',
  areaDescription: '5 Gehminuten vom Bahnhof Zug',
  areaDescription_en: '5 minutes on foot from Zug station',
  areaDescription_de: '',
  paymentRoute: 'direct',
  bookingSystem: 'ptminder',
  bookingPortalUrl: 'https://portal.example.test/mojo',
  priority: '1',
  hours_1: '08:00–20:00',
  hours_2: '08:00–20:00',
  hours_3: '08:00–20:00',
  hours_4: '08:00–20:00',
  hours_5: '08:00–20:00',
  hours_6: '',
  hours_7: '',
}

describe('opening hours as typed', () => {
  it('understands the usual ways of writing times', () => {
    expect(parsePeriods('8-12, 14:00–20:00', 1)).toEqual([
      { weekday: 1, from: '08:00', to: '12:00' },
      { weekday: 1, from: '14:00', to: '20:00' },
    ])
    expect(parsePeriods('14.30 bis 18; 9:15 - 12', 3)).toEqual([
      { weekday: 3, from: '09:15', to: '12:00' },
      { weekday: 3, from: '14:30', to: '18:00' },
    ])
    expect(parsePeriods('06:00-24:00', 7)).toEqual([{ weekday: 7, from: '06:00', to: '24:00' }])
    expect(parsePeriods('  ', 2)).toEqual([])
  })

  it.each(['abends', '12-8', '8-8', '8:60-9', '8-25', '8', '8-12 14-20', '-'])(
    'refuses «%s» instead of guessing',
    (value) => {
      expect(parsePeriods(value, 1)).toBeNull()
    },
  )
})

describe('studios and rooms', () => {
  it('needs the login like every settings page', async () => {
    const { get, post, config } = setup()
    for (const path of [
      '/admin/studios',
      '/admin/studios/mojo',
      '/admin/rooms/mojo-1',
      '/admin/offers',
    ]) {
      expect((await get(path)).headers.get('location')).toBe('/admin/login')
    }
    expect((await post('/admin/offers/o2', { name: 'X' })).headers.get('location')).toBe(
      '/admin/login',
    )
    expect((await post('/admin/studios/mojo/remove')).headers.get('location')).toBe('/admin/login')
    expect(config.locations[0]!.studios).toHaveLength(1)
  })

  it('lists locations, studios, rooms and opening hours', async () => {
    const { login, text } = setup()
    await login()
    const page = await text('/admin/studios')
    for (const expected of [
      'Studios und Räume',
      'Zug',
      'Studio Mojo',
      'Musterstrasse 1, 6300 Zug',
      'Raum 1',
      'Mo 08:00–20:00',
      'So 08:00–20:00',
      'noch keine Adresse',
      'in Vorbereitung (wird nicht angeboten)',
    ]) {
      expect(page).toContain(expected)
    }
  })

  it('changes a studio, and the changed opening hours change what is offered', async () => {
    const { app, login, post, text, studio } = setup()
    await login()
    const slots = async () => {
      const response = await app.request(
        '/v1/slots?locations=zug&offer=einzelstunde&from=2026-12-09&to=2026-12-09',
      )
      return ((await response.json()) as { slots: { localStart: string }[] }).slots.map(
        (s) => s.localStart,
      )
    }
    const before = await slots()
    expect(before.length).toBeGreaterThan(0)

    const form = await text('/admin/studios/mojo')
    expect(form).toContain('value="08:00–20:00"')
    expect(form).toContain('value="5 minutes on foot from Zug station"')

    // Wednesday only from 10:30, weekend closed.
    const response = await post('/admin/studios/mojo', {
      ...mojo,
      address: 'Neugasse 5, 6300 Zug',
      hours_3: '10.30-20',
      paymentRoute: 'via_studio',
    })
    expect(response.headers.get('location')).toBe('/admin/studios?saved=1')
    expect(studio('mojo')).toMatchObject({
      address: 'Neugasse 5, 6300 Zug',
      paymentRoute: 'via_studio',
      areaDescriptionI18n: { en: '5 minutes on foot from Zug station' },
      bookingPortalUrl: 'https://portal.example.test/mojo',
    })
    expect(studio('mojo')!.openingHours).toContainEqual({ weekday: 3, from: '10:30', to: '20:00' })
    expect(studio('mojo')!.openingHours.some((h) => h.weekday === 6)).toBe(false)

    const after = await slots()
    expect(after.length).toBeLessThan(before.length)
    expect(after.every((start) => start >= '2026-12-09T10:30')).toBe(true)
  })

  it('shows what was typed again when something is wrong, and changes nothing', async () => {
    const { login, post, studio } = setup()
    await login()
    const response = await post('/admin/studios/mojo', {
      ...mojo,
      name: '',
      hours_2: 'ab <mittag>',
      bookingPortalUrl: 'portal',
      priority: '0',
    })
    expect(response.status).toBe(422)
    const page = await response.text()
    for (const expected of [
      'Nicht gespeichert',
      'Bitte fülle dieses Feld aus.',
      'Bitte gib Zeiten an wie 08:00–12:00, 14:00–20:00 (leer = geschlossen).',
      'Bitte gib eine vollständige Webadresse an (https://…).',
      'Bitte gib eine ganze Zahl im erlaubten Bereich an.',
      'value="ab &lt;mittag&gt;"',
    ]) {
      expect(page).toContain(expected)
    }
    expect(studio('mojo')!.name).toBe('Studio Mojo')
  })

  it('adds a studio to a location and a room to a studio', async () => {
    const { login, post, text, config } = setup()
    await login()
    expect(
      (
        await post('/admin/studios/new?location=loc-zuerich', { ...mojo, name: 'Studio Neu' })
      ).headers.get('location'),
    ).toBe('/admin/studios?saved=1')
    const created = config.locations[1]!.studios.find((s) => s.name === 'Studio Neu')!
    expect(created.rooms).toEqual([])
    expect(await text('/admin/studios')).toContain(
      'Noch kein Raum – hier kann nichts angeboten werden.',
    )

    await post(`/admin/rooms/new?studio=${created.id}`, { name: 'Reformer-Raum', priority: '2' })
    expect(created.rooms).toMatchObject([
      { name: 'Reformer-Raum', priority: 2, calendarSource: null },
    ])
    // A room without a calendar counts as occupied: the overview says so.
    expect(await text('/admin')).toContain('Zürich – Studio Neu – Reformer-Raum')

    expect((await post('/admin/studios/new?location=nope', mojo)).headers.get('location')).toBe(
      '/admin/studios?missing=1',
    )
    expect(
      (await post('/admin/rooms/new?studio=nope', { name: 'X', priority: '1' })).headers.get(
        'location',
      ),
    ).toBe('/admin/studios?missing=1')
  })

  it('renames a room', async () => {
    const { login, post, studio } = setup()
    await login()
    await post('/admin/rooms/mojo-2', { name: 'Kleiner Raum', priority: '3' })
    expect(studio('mojo')!.rooms[1]).toMatchObject({
      id: 'mojo-2',
      name: 'Kleiner Raum',
      priority: 3,
    })
    const empty = await post('/admin/rooms/mojo-2', { name: ' ', priority: 'x' })
    expect(empty.status).toBe(422)
    expect(studio('mojo')!.rooms[1]!.name).toBe('Kleiner Raum')
  })

  it('removes a room or a studio only after a warning and on the button', async () => {
    const { login, get, post, studio, config } = setup()
    await login()
    const warning = await get('/admin/rooms/mojo-2/remove')
    expect(warning.status).toBe(200)
    expect(await warning.text()).toContain(
      '«Studio Mojo – Raum 2» wird mit seinem Kalender entfernt.',
    )
    expect(studio('mojo')!.rooms).toHaveLength(2)

    expect((await post('/admin/rooms/mojo-2/remove')).headers.get('location')).toBe(
      '/admin/studios?removed=1',
    )
    expect(studio('mojo')!.rooms.map((r) => r.id)).toEqual(['mojo-1'])
    expect((await post('/admin/rooms/mojo-2/remove')).headers.get('location')).toBe(
      '/admin/studios?missing=1',
    )

    expect(await (await get('/admin/studios/mojo/remove')).text()).toContain(
      '«Studio Mojo» wird mit 1 Raum/Räumen und deren Kalendern entfernt.',
    )
    expect(config.locations[0]!.studios).toHaveLength(1)
    await post('/admin/studios/mojo/remove')
    expect(config.locations[0]!.studios).toHaveLength(0)
  })

  it('renames a location and takes it out of the offer', async () => {
    const { login, post, text, config } = setup()
    await login()
    expect(await text('/admin/locations/loc-zug')).toContain('value="Zug"')
    await post('/admin/locations/loc-zug', { name: 'Zug Zentrum', status: 'in_preparation' })
    expect(config.locations[0]).toMatchObject({ name: 'Zug Zentrum', status: 'in_preparation' })
    expect((await post('/admin/locations/loc-zug', { name: '', status: 'x' })).status).toBe(422)
    expect(
      (await post('/admin/locations/nope', { name: 'X', status: 'active' })).headers.get(
        'location',
      ),
    ).toBe('/admin/studios?missing=1')
  })
})

describe('offers', () => {
  const offer = {
    name: 'Reformer intensiv',
    name_en: 'Reformer intensive',
    name_de: '',
    durationMinutes: '75',
    price: '165.50',
    bookable: 'on',
  }

  it('makes a readable, unique slug from the name', () => {
    expect(offerSlug("Reformer intensiv (60')", [])).toBe('reformer-intensiv-60')
    expect(offerSlug('Einführung für Läufer', [])).toBe('einfuehrung-fuer-laeufer')
    expect(offerSlug('Einzelstunde', ['einzelstunde', 'einzelstunde-2'])).toBe('einzelstunde-3')
    expect(offerSlug('!!!', [])).toBe('offer')
  })

  it('adds an offer that the form then offers', async () => {
    const { app, login, post, text, config } = setup()
    await login()
    expect((await post('/admin/offers/new', offer)).headers.get('location')).toBe(
      '/admin/offers?saved=1',
    )
    expect(config.offers.at(-1)).toMatchObject({
      slug: 'reformer-intensiv',
      name: 'Reformer intensiv',
      nameI18n: { en: 'Reformer intensive' },
      durationMinutes: 75,
      priceRappen: 16550,
      currency: 'CHF',
      bookable: true,
    })
    const page = await text('/admin/offers')
    expect(page).toContain('75 Min.')
    expect(page).toContain('CHF 165.50')
    expect(page).toContain('Englisch: Reformer intensive')

    const publicConfig = (await (await app.request('/v1/config')).json()) as {
      offers: { slug: string; name: string }[]
    }
    expect(publicConfig.offers).toContainEqual(
      expect.objectContaining({ slug: 'reformer-intensiv', name: 'Reformer intensive' }),
    )
  })

  it('changes price and duration and switches an offer off', async () => {
    const { login, post, text, config } = setup()
    await login()
    const stored = config.offers.find((o) => o.slug === 'einzelstunde')!
    expect(await text(`/admin/offers/${stored.id}`)).toContain('value="140.00"')
    // An unticked box is simply not sent.
    await post(`/admin/offers/${stored.id}`, {
      name: 'Einzelstunde',
      durationMinutes: '60',
      price: 'CHF 150',
    })
    expect(stored).toMatchObject({
      slug: 'einzelstunde',
      priceRappen: 15000,
      bookable: false,
      nameI18n: {},
    })
    expect(await text('/admin/offers')).toContain('wird nicht angeboten')
  })

  it.each([
    ['no price', { price: '' }, 'Bitte fülle dieses Feld aus.'],
    ['a price in words', { price: 'gratis' }, 'zum Beispiel 140 oder 140.50'],
    ['a price with three decimals', { price: '140.505' }, 'zum Beispiel 140 oder 140.50'],
    ['a negative price', { price: '-10' }, 'zum Beispiel 140 oder 140.50'],
    ['a duration that is too short', { durationMinutes: '10' }, 'ganze Zahl im erlaubten Bereich'],
    ['a name that is too long', { name: 'x'.repeat(101) }, 'Dieser Text ist zu lang.'],
  ])('refuses %s', async (_case, wrong, message) => {
    const { login, post, config } = setup()
    await login()
    const count = config.offers.length
    const response = await post('/admin/offers/new', { ...offer, ...wrong })
    expect(response.status).toBe(422)
    expect(await response.text()).toContain(message)
    expect(config.offers).toHaveLength(count)
  })

  it('escapes what was typed', async () => {
    const { login, post, text } = setup()
    await login()
    await post('/admin/offers/new', { ...offer, name: '<script>alert(1)</script>' })
    const page = await text('/admin/offers')
    expect(page).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(page).not.toContain('<script>alert(1)')
  })
})
