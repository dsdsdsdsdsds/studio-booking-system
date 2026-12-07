import type { IsoWeekday } from '@studio-booking/core'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { html } from 'hono/html'
import type { CatalogRepository } from '../admin/catalog'
import {
  WEEKDAYS,
  formatPeriods,
  locationToForm,
  offerToForm,
  parseLocation,
  parseOffer,
  parseRoom,
  parseStudio,
  roomToForm,
  studioToForm,
} from '../admin/catalog-forms'
import type { CatalogError, CatalogResult } from '../admin/catalog-forms'
import type { FormValues } from '../admin/forms'
import { LOCALES } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import { formatMoney } from '../mail/format'
import type { TenantConfig } from '../slots/repository'
import { selectInput, textInput } from './pages'
import type { Page } from './pages'

/** What the settings pages provide to the pages for studios, rooms and offers. */
export interface CatalogRouteDeps {
  catalog: CatalogRepository
  /** Confirmed appointments that have not ended yet in a studio or room. */
  appointmentsAhead: (
    tenantId: string,
    where: { studioId?: string; roomId?: string },
  ) => Promise<number>
  load: () => Promise<{ config: TenantConfig; locale: Locale }>
  /** Renders a page inside the frame of the settings pages. */
  page: (
    c: Context,
    locale: Locale,
    title: string,
    body: Page,
    status?: 200 | 422,
  ) => Response | Promise<Response>
  formValues: (c: Context) => Promise<FormValues>
}

/** Wording of the pages for studios, rooms and offers per language. */
const en = {
  navStudios: 'Studios',
  saved: 'Saved.',
  failed: 'Not saved – please check the marked fields.',
  removed: 'Removed.',
  missing: 'This entry does not exist (any more).',
  save: 'Save',
  back: 'Back',
  errors: {
    required: 'Please fill in this field.',
    too_long: 'This text is too long.',
    url: 'Please enter a complete web address (https://…).',
    number: 'Please enter a whole number in the allowed range.',
    hours: 'Please enter times like 08:00–12:00, 14:00–20:00 (empty = closed).',
    price: 'Please enter the price in francs, for example 140 or 140.50.',
    choice: 'Please choose one of the options.',
  } satisfies Record<CatalogError, string>,
  languages: { en: 'English', de: 'German' } satisfies Record<Locale, string>,
  weekdays: {
    1: 'Monday',
    2: 'Tuesday',
    3: 'Wednesday',
    4: 'Thursday',
    5: 'Friday',
    6: 'Saturday',
    7: 'Sunday',
  } satisfies Record<IsoWeekday, string>,
  weekdaysShort: { 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat', 7: 'Sun' },
  studios: {
    title: 'Studios and rooms',
    intro:
      'A room is only offered while its studio is open and its calendar shows it as free. The exact address is only ever shown in the confirmation.',
    statuses: { active: 'active', in_preparation: 'in preparation (not offered)' },
    editLocation: 'Edit location',
    noStudios: 'No studio yet.',
    addStudio: 'Add a studio',
    editStudio: 'Edit studio',
    addRoom: 'Add a room',
    noRooms: 'No room yet – nothing can be offered here.',
    noAddress: 'no address yet',
    closed: 'No opening hours yet – nothing is offered here.',
    routes: { direct: 'Customer pays you', via_studio: 'Studio charges the customer' },
    remove: 'Remove',
  },
  location: {
    title: 'Edit location',
    name: 'Name',
    status: 'Status',
  },
  studio: {
    titleNew: 'New studio',
    titleEdit: 'Edit studio',
    name: 'Name',
    address: 'Address (only in the confirmation)',
    areaDescription: 'Approximate location, shown with every free time',
    areaHint: 'For example «5 minutes on foot from the station». Never the address.',
    areaIn: (language: string) => `Approximate location in ${language} (empty = text above)`,
    bookingSystem: 'Booking system of the studio',
    systems: { ptminder: 'PTminder', kenko: 'Kenko', other: 'other' },
    bookingPortalUrl: 'Link to the booking portal of the studio',
    portalHint: 'Appears in your notification, so that you can book the room.',
    priority: 'Order (the lower number is preferred)',
    paymentRoute: 'Payment',
    hoursTitle: 'Opening hours',
    hoursHint: 'Per day, for example 08:00–12:00, 14:00–20:00. Empty = closed.',
    removeTitle: 'Remove studio',
    removeWarning: (name: string, rooms: number) =>
      `«${name}» is removed with its ${rooms} room(s) and their calendars. Requests and appointments stay, but no longer show this studio. This cannot be undone.`,
    removeConfirm: 'Remove studio for good',
  },
  appointmentsAhead: (count: number) =>
    `Careful: ${count} confirmed appointment(s) are still ahead here. They stay confirmed, but lose their place – tell these customers where to go, or cancel the appointments first.`,
  room: {
    titleNew: 'New room',
    titleEdit: 'Edit room',
    name: 'Name',
    priority: 'Order (the lower number is preferred)',
    calendarHint: 'A new room needs a calendar (Calendars), otherwise it counts as occupied.',
    removeTitle: 'Remove room',
    removeWarning: (name: string) =>
      `«${name}» is removed together with its calendar. Requests and appointments stay, but no longer show this room. This cannot be undone.`,
    removeConfirm: 'Remove room for good',
  },
  offers: {
    title: 'Offers',
    intro:
      'A changed price or duration applies to new requests only. Offers are not deleted but switched off.',
    add: 'Add an offer',
    edit: 'Edit',
    minutes: 'min',
    off: 'not offered',
    titleNew: 'New offer',
    titleEdit: 'Edit offer',
    name: 'Name',
    nameIn: (language: string) => `Name in ${language} (empty = name above)`,
    durationMinutes: 'Duration in minutes',
    price: 'Price in CHF (including VAT)',
    bookable: 'Can be requested through the form',
  },
}

const de: typeof en = {
  navStudios: 'Studios',
  saved: 'Gespeichert.',
  failed: 'Nicht gespeichert – bitte prüfe die markierten Felder.',
  removed: 'Entfernt.',
  missing: 'Diesen Eintrag gibt es nicht (mehr).',
  save: 'Speichern',
  back: 'Zurück',
  errors: {
    required: 'Bitte fülle dieses Feld aus.',
    too_long: 'Dieser Text ist zu lang.',
    url: 'Bitte gib eine vollständige Webadresse an (https://…).',
    number: 'Bitte gib eine ganze Zahl im erlaubten Bereich an.',
    hours: 'Bitte gib Zeiten an wie 08:00–12:00, 14:00–20:00 (leer = geschlossen).',
    price: 'Bitte gib den Preis in Franken an, zum Beispiel 140 oder 140.50.',
    choice: 'Bitte wähle eine der Möglichkeiten.',
  },
  languages: { en: 'Englisch', de: 'Deutsch' },
  weekdays: {
    1: 'Montag',
    2: 'Dienstag',
    3: 'Mittwoch',
    4: 'Donnerstag',
    5: 'Freitag',
    6: 'Samstag',
    7: 'Sonntag',
  },
  weekdaysShort: { 1: 'Mo', 2: 'Di', 3: 'Mi', 4: 'Do', 5: 'Fr', 6: 'Sa', 7: 'So' },
  studios: {
    title: 'Studios und Räume',
    intro:
      'Ein Raum wird nur angeboten, solange sein Studio geöffnet ist und sein Kalender ihn als frei zeigt. Die genaue Adresse erscheint immer erst in der Zusage.',
    statuses: { active: 'aktiv', in_preparation: 'in Vorbereitung (wird nicht angeboten)' },
    editLocation: 'Standort bearbeiten',
    noStudios: 'Noch kein Studio.',
    addStudio: 'Studio hinzufügen',
    editStudio: 'Studio bearbeiten',
    addRoom: 'Raum hinzufügen',
    noRooms: 'Noch kein Raum – hier kann nichts angeboten werden.',
    noAddress: 'noch keine Adresse',
    closed: 'Noch keine Öffnungszeiten – hier wird nichts angeboten.',
    routes: { direct: 'Kunde bezahlt dich', via_studio: 'Studio verrechnet dem Kunden' },
    remove: 'Entfernen',
  },
  location: {
    title: 'Standort bearbeiten',
    name: 'Name',
    status: 'Status',
  },
  studio: {
    titleNew: 'Neues Studio',
    titleEdit: 'Studio bearbeiten',
    name: 'Name',
    address: 'Adresse (nur in der Zusage)',
    areaDescription: 'Ungefähre Lage, erscheint bei jeder freien Zeit',
    areaHint: 'Zum Beispiel «5 Gehminuten vom Bahnhof». Nie die Adresse.',
    areaIn: (language) => `Ungefähre Lage auf ${language} (leer = Text oben)`,
    bookingSystem: 'Buchungssystem des Studios',
    systems: { ptminder: 'PTminder', kenko: 'Kenko', other: 'anderes' },
    bookingPortalUrl: 'Link zum Buchungsportal des Studios',
    portalHint: 'Erscheint in deiner Benachrichtigung, damit du den Raum buchen kannst.',
    priority: 'Reihenfolge (die kleinere Zahl wird bevorzugt)',
    paymentRoute: 'Bezahlung',
    hoursTitle: 'Öffnungszeiten',
    hoursHint: 'Je Tag, zum Beispiel 08:00–12:00, 14:00–20:00. Leer = geschlossen.',
    removeTitle: 'Studio entfernen',
    removeWarning: (name, rooms) =>
      `«${name}» wird mit ${rooms} Raum/Räumen und deren Kalendern entfernt. Anfragen und Termine bleiben, zeigen dieses Studio aber nicht mehr. Das lässt sich nicht rückgängig machen.`,
    removeConfirm: 'Studio endgültig entfernen',
  },
  appointmentsAhead: (count) =>
    `Achtung: Hier stehen noch ${count} bestätigte Termine bevor. Sie bleiben bestätigt, verlieren aber ihren Ort – sag diesen Kunden, wohin sie kommen sollen, oder sage die Termine zuerst ab.`,
  room: {
    titleNew: 'Neuer Raum',
    titleEdit: 'Raum bearbeiten',
    name: 'Name',
    priority: 'Reihenfolge (die kleinere Zahl wird bevorzugt)',
    calendarHint: 'Ein neuer Raum braucht einen Kalender (Kalender), sonst gilt er als belegt.',
    removeTitle: 'Raum entfernen',
    removeWarning: (name) =>
      `«${name}» wird mit seinem Kalender entfernt. Anfragen und Termine bleiben, zeigen diesen Raum aber nicht mehr. Das lässt sich nicht rückgängig machen.`,
    removeConfirm: 'Raum endgültig entfernen',
  },
  offers: {
    title: 'Angebote',
    intro:
      'Ein geänderter Preis oder eine geänderte Dauer gilt nur für neue Anfragen. Angebote werden nicht gelöscht, sondern abgeschaltet.',
    add: 'Angebot hinzufügen',
    edit: 'Bearbeiten',
    minutes: 'Min.',
    off: 'wird nicht angeboten',
    titleNew: 'Neues Angebot',
    titleEdit: 'Angebot bearbeiten',
    name: 'Name',
    nameIn: (language) => `Name auf ${language} (leer = Name oben)`,
    durationMinutes: 'Dauer in Minuten',
    price: 'Preis in CHF (inklusive MWST)',
    bookable: 'Kann über das Formular angefragt werden',
  },
}

const TEXTS: Record<Locale, typeof en> = { en, de }
type Texts = typeof en
type Errors = Record<string, CatalogError>

/** Titles the frame needs, for the navigation of the settings pages. */
export function catalogTitles(locale: Locale): { studios: string; offers: string } {
  return { studios: TEXTS[locale].navStudios, offers: TEXTS[locale].offers.title }
}

function field(
  t: Texts,
  values: FormValues,
  errors: Errors,
  name: string,
  label: string,
  hint?: string,
): Page {
  const error = errors[name]
  return textInput(name, label, values[name] ?? '', { hint, error: error && t.errors[error] })
}

function choice(
  t: Texts,
  values: FormValues,
  errors: Errors,
  name: string,
  label: string,
  choices: [string, string][],
): Page {
  const error = errors[name]
  return selectInput(name, label, choices, values[name] ?? '', error && t.errors[error])
}

const failedNotice = (t: Texts, errors: Errors) =>
  Object.keys(errors).length > 0 ? html`<p class="notice error">${t.failed}</p>` : ''

function studiosPage(t: Texts, config: TenantConfig, notice: Page | ''): Page {
  const hours = (studio: TenantConfig['locations'][number]['studios'][number]) =>
    WEEKDAYS.map((weekday) => [weekday, formatPeriods(studio.openingHours, weekday)] as const)
      .filter(([, periods]) => periods !== '')
      .map(([weekday, periods]) => `${t.weekdaysShort[weekday]} ${periods}`)
      .join(' · ')
  return html`<p>${t.studios.intro}</p>
    ${notice}
    ${config.locations.map(
      (location) =>
        html`<h2>${location.name}</h2>
          <p class="muted">
            ${t.studios.statuses[location.status]} ·
            <a href="/admin/locations/${location.id}">${t.studios.editLocation}</a>
          </p>
          ${
            location.studios.length === 0
              ? html`<p class="muted">${t.studios.noStudios}</p>`
              : location.studios.map(
                  (studio) =>
                    html`<div class="card">
                      <strong>${studio.name}</strong><br />
                      ${studio.address ?? t.studios.noAddress}<br />
                      ${t.studios.routes[studio.paymentRoute]}<br />
                      ${hours(studio) || html`<span class="field-error">${t.studios.closed}</span>`}
                      <ul class="plain">
                        ${
                          studio.rooms.length === 0
                            ? html`<li class="field-error">${t.studios.noRooms}</li>`
                            : studio.rooms.map(
                                (room) =>
                                  html`<li>
                                    <a href="/admin/rooms/${room.id}">${room.name}</a>
                                  </li>`,
                              )
                        }
                      </ul>
                      <div class="actions">
                        <a href="/admin/studios/${studio.id}">${t.studios.editStudio}</a>
                        <a href="/admin/rooms/new?studio=${studio.id}">${t.studios.addRoom}</a>
                      </div>
                    </div>`,
                )
          }
          <p><a href="/admin/studios/new?location=${location.id}">${t.studios.addStudio}</a></p>`,
    )}`
}

function studioForm(t: Texts, values: FormValues, errors: Errors, removeUrl: string | null): Page {
  const f = (name: string, label: string, hint?: string) =>
    field(t, values, errors, name, label, hint)
  return html`${failedNotice(t, errors)}
    <form method="post">
      ${f('name', t.studio.name)} ${f('address', t.studio.address)}
      ${f('areaDescription', t.studio.areaDescription, t.studio.areaHint)}
      ${LOCALES.map((locale) =>
        f(`areaDescription_${locale}`, t.studio.areaIn(t.languages[locale])),
      )}
      ${choice(t, values, errors, 'paymentRoute', t.studio.paymentRoute, [
        ['direct', t.studios.routes.direct],
        ['via_studio', t.studios.routes.via_studio],
      ])}
      ${choice(t, values, errors, 'bookingSystem', t.studio.bookingSystem, [
        ['ptminder', t.studio.systems.ptminder],
        ['kenko', t.studio.systems.kenko],
        ['other', t.studio.systems.other],
      ])}
      ${f('bookingPortalUrl', t.studio.bookingPortalUrl, t.studio.portalHint)}
      ${f('priority', t.studio.priority)}
      <h2>${t.studio.hoursTitle}</h2>
      <p class="hint">${t.studio.hoursHint}</p>
      ${WEEKDAYS.map((weekday) => f(`hours_${weekday}`, t.weekdays[weekday]))}
      <button type="submit">${t.save}</button>
    </form>
    ${removeUrl ? html`<p><a href="${removeUrl}">${t.studio.removeTitle}</a></p>` : ''}
    <p><a href="/admin/studios">${t.back}</a></p>`
}

function roomForm(t: Texts, values: FormValues, errors: Errors, removeUrl: string | null): Page {
  return html`${failedNotice(t, errors)}
    <form method="post">
      ${field(t, values, errors, 'name', t.room.name)}
      ${field(t, values, errors, 'priority', t.room.priority)}
      ${removeUrl ? '' : html`<p class="hint">${t.room.calendarHint}</p>`}
      <button type="submit">${t.save}</button>
    </form>
    ${removeUrl ? html`<p><a href="${removeUrl}">${t.room.removeTitle}</a></p>` : ''}
    <p><a href="/admin/studios">${t.back}</a></p>`
}

function confirmRemoval(t: Texts, warning: string, button: string, ahead: number): Page {
  return html`${ahead > 0 ? html`<p class="notice error">${t.appointmentsAhead(ahead)}</p>` : ''}
    <p class="notice error">${warning}</p>
    <form method="post"><button type="submit">${button}</button></form>
    <p><a href="/admin/studios">${t.back}</a></p>`
}

function offersPage(t: Texts, locale: Locale, config: TenantConfig, notice: Page | ''): Page {
  return html`<p>${t.offers.intro}</p>
    ${notice}
    ${config.offers.map(
      (offer) =>
        html`<div class="card">
          <strong>${offer.name}</strong>
          ${offer.bookable ? '' : html`<span class="muted">– ${t.offers.off}</span>`}<br />
          ${offer.durationMinutes} ${t.offers.minutes} ·
          ${formatMoney(offer.priceRappen, offer.currency)}
          ${LOCALES.filter((l) => l !== locale && offer.nameI18n[l]).map(
            (l) => html`<br /><span class="muted">${t.languages[l]}: ${offer.nameI18n[l]}</span>`,
          )}
          <div class="actions"><a href="/admin/offers/${offer.id}">${t.offers.edit}</a></div>
        </div>`,
    )}
    <p><a href="/admin/offers/new">${t.offers.add}</a></p>`
}

function offerForm(t: Texts, values: FormValues, errors: Errors): Page {
  const f = (name: string, label: string) => field(t, values, errors, name, label)
  return html`${failedNotice(t, errors)}
    <form method="post">
      ${f('name', t.offers.name)}
      ${LOCALES.map((locale) => f(`name_${locale}`, t.offers.nameIn(t.languages[locale])))}
      ${f('durationMinutes', t.offers.durationMinutes)} ${f('price', t.offers.price)}
      <p>
        <label
          ><input type="checkbox" name="bookable" ${values.bookable ? html`checked` : ''} />
          ${t.offers.bookable}</label
        >
      </p>
      <button type="submit">${t.save}</button>
    </form>
    <p><a href="/admin/offers">${t.back}</a></p>`
}

/**
 * Pages for locations, studios, rooms and offers (Pflichtenheft A7). Mounted inside the settings
 * pages, behind their login. Removing a studio or room asks for confirmation on a page of its
 * own; as everywhere, only a button (POST) changes anything.
 */
export function catalogRoutes(deps: CatalogRouteDeps) {
  const app = new Hono()
  const redirect = (c: Context, path: string) => c.redirect(path, 303)
  const context = async () => {
    const { config, locale } = await deps.load()
    const studios = config.locations.flatMap((location) =>
      location.studios.map((studio) => ({ studio, location })),
    )
    const rooms = studios.flatMap(({ studio }) => studio.rooms.map((room) => ({ room, studio })))
    return { config, locale, t: TEXTS[locale], studios, rooms }
  }
  const notice = (c: Context, t: Texts): Page | '' =>
    c.req.query('saved')
      ? html`<p class="notice">${t.saved}</p>`
      : c.req.query('removed')
        ? html`<p class="notice">${t.removed}</p>`
        : c.req.query('missing')
          ? html`<p class="notice error">${t.missing}</p>`
          : ''
  /** Shows the form again with what was typed, or stores the entry and goes back to the list. */
  const submit = async <T>(
    c: Context,
    parse: (values: FormValues) => CatalogResult<T>,
    form: (values: FormValues, errors: Errors) => Response | Promise<Response>,
    store: (value: T) => Promise<string | boolean | null>,
    list: string,
  ) => {
    const values = await deps.formValues(c)
    const result = parse(values)
    if (!result.ok) return form(values, result.errors)
    const stored = await store(result.value)
    return redirect(c, stored ? `${list}?saved=1` : `${list}?missing=1`)
  }

  app.get('/studios', async (c) => {
    const { t, locale, config } = await context()
    return deps.page(c, locale, t.studios.title, studiosPage(t, config, notice(c, t)))
  })

  const locationPage = async (c: Context, values: FormValues | null, errors: Errors) => {
    const { t, locale, config } = await context()
    const location = config.locations.find((l) => l.id === c.req.param('id'))
    if (!location) return null
    const shown = values ?? locationToForm(location)
    return deps.page(
      c,
      locale,
      t.location.title,
      html`${failedNotice(t, errors)}
        <form method="post">
          ${field(t, shown, errors, 'name', t.location.name)}
          ${choice(t, shown, errors, 'status', t.location.status, [
            ['active', t.studios.statuses.active],
            ['in_preparation', t.studios.statuses.in_preparation],
          ])}
          <button type="submit">${t.save}</button>
        </form>
        <p><a href="/admin/studios">${t.back}</a></p>`,
      values ? 422 : 200,
    )
  }
  app.get('/locations/:id', async (c) => {
    return (await locationPage(c, null, {})) ?? redirect(c, '/admin/studios?missing=1')
  })
  app.post('/locations/:id', async (c) => {
    const { config } = await context()
    return submit(
      c,
      parseLocation,
      async (values, errors) =>
        (await locationPage(c, values, errors)) ?? redirect(c, '/admin/studios?missing=1'),
      (value) => deps.catalog.updateLocation(config.tenantId, c.req.param('id'), value),
      '/admin/studios',
    )
  })

  app.get('/studios/new', async (c) => {
    const { t, locale, config } = await context()
    if (!config.locations.some((l) => l.id === c.req.query('location'))) {
      return redirect(c, '/admin/studios?missing=1')
    }
    return deps.page(c, locale, t.studio.titleNew, studioForm(t, studioToForm(null), {}, null))
  })
  app.post('/studios/new', async (c) => {
    const { t, locale, config } = await context()
    const location = config.locations.find((l) => l.id === c.req.query('location'))
    if (!location) return redirect(c, '/admin/studios?missing=1')
    return submit(
      c,
      (values) => parseStudio(values, location.id),
      (values, errors) =>
        deps.page(c, locale, t.studio.titleNew, studioForm(t, values, errors, null), 422),
      (value) => deps.catalog.saveStudio(config.tenantId, null, value),
      '/admin/studios',
    )
  })
  app.get('/studios/:id', async (c) => {
    const { t, locale, studios } = await context()
    const found = studios.find(({ studio }) => studio.id === c.req.param('id'))
    if (!found) return redirect(c, '/admin/studios?missing=1')
    const removeUrl = `/admin/studios/${found.studio.id}/remove`
    return deps.page(
      c,
      locale,
      t.studio.titleEdit,
      studioForm(t, studioToForm(found.studio), {}, removeUrl),
    )
  })
  app.post('/studios/:id', async (c) => {
    const { t, locale, config, studios } = await context()
    const found = studios.find(({ studio }) => studio.id === c.req.param('id'))
    if (!found) return redirect(c, '/admin/studios?missing=1')
    const removeUrl = `/admin/studios/${found.studio.id}/remove`
    return submit(
      c,
      (values) => parseStudio(values, found.location.id),
      (values, errors) =>
        deps.page(c, locale, t.studio.titleEdit, studioForm(t, values, errors, removeUrl), 422),
      (value) => deps.catalog.saveStudio(config.tenantId, found.studio.id, value),
      '/admin/studios',
    )
  })
  app.get('/studios/:id/remove', async (c) => {
    const { t, locale, config, studios } = await context()
    const found = studios.find(({ studio }) => studio.id === c.req.param('id'))
    if (!found) return redirect(c, '/admin/studios?missing=1')
    return deps.page(
      c,
      locale,
      t.studio.removeTitle,
      confirmRemoval(
        t,
        t.studio.removeWarning(found.studio.name, found.studio.rooms.length),
        t.studio.removeConfirm,
        await deps.appointmentsAhead(config.tenantId, { studioId: found.studio.id }),
      ),
    )
  })
  app.post('/studios/:id/remove', async (c) => {
    const { config } = await context()
    const removed = await deps.catalog.deleteStudio(config.tenantId, c.req.param('id'))
    return redirect(c, removed ? '/admin/studios?removed=1' : '/admin/studios?missing=1')
  })

  app.get('/rooms/new', async (c) => {
    const { t, locale, studios } = await context()
    if (!studios.some(({ studio }) => studio.id === c.req.query('studio'))) {
      return redirect(c, '/admin/studios?missing=1')
    }
    return deps.page(c, locale, t.room.titleNew, roomForm(t, roomToForm(null), {}, null))
  })
  app.post('/rooms/new', async (c) => {
    const { t, locale, config, studios } = await context()
    const found = studios.find(({ studio }) => studio.id === c.req.query('studio'))
    if (!found) return redirect(c, '/admin/studios?missing=1')
    return submit(
      c,
      (values) => parseRoom(values, found.studio.id),
      (values, errors) =>
        deps.page(c, locale, t.room.titleNew, roomForm(t, values, errors, null), 422),
      (value) => deps.catalog.saveRoom(config.tenantId, null, value),
      '/admin/studios',
    )
  })
  app.get('/rooms/:id', async (c) => {
    const { t, locale, rooms } = await context()
    const found = rooms.find(({ room }) => room.id === c.req.param('id'))
    if (!found) return redirect(c, '/admin/studios?missing=1')
    const removeUrl = `/admin/rooms/${found.room.id}/remove`
    return deps.page(
      c,
      locale,
      `${t.room.titleEdit} – ${found.studio.name}`,
      roomForm(t, roomToForm(found.room), {}, removeUrl),
    )
  })
  app.post('/rooms/:id', async (c) => {
    const { t, locale, config, rooms } = await context()
    const found = rooms.find(({ room }) => room.id === c.req.param('id'))
    if (!found) return redirect(c, '/admin/studios?missing=1')
    const removeUrl = `/admin/rooms/${found.room.id}/remove`
    return submit(
      c,
      (values) => parseRoom(values, found.studio.id),
      (values, errors) =>
        deps.page(c, locale, t.room.titleEdit, roomForm(t, values, errors, removeUrl), 422),
      (value) => deps.catalog.saveRoom(config.tenantId, found.room.id, value),
      '/admin/studios',
    )
  })
  app.get('/rooms/:id/remove', async (c) => {
    const { t, locale, config, rooms } = await context()
    const found = rooms.find(({ room }) => room.id === c.req.param('id'))
    if (!found) return redirect(c, '/admin/studios?missing=1')
    return deps.page(
      c,
      locale,
      t.room.removeTitle,
      confirmRemoval(
        t,
        t.room.removeWarning(`${found.studio.name} – ${found.room.name}`),
        t.room.removeConfirm,
        await deps.appointmentsAhead(config.tenantId, { roomId: found.room.id }),
      ),
    )
  })
  app.post('/rooms/:id/remove', async (c) => {
    const { config } = await context()
    const removed = await deps.catalog.deleteRoom(config.tenantId, c.req.param('id'))
    return redirect(c, removed ? '/admin/studios?removed=1' : '/admin/studios?missing=1')
  })

  app.get('/offers', async (c) => {
    const { t, locale, config } = await context()
    return deps.page(c, locale, t.offers.title, offersPage(t, locale, config, notice(c, t)))
  })
  app.get('/offers/new', async (c) => {
    const { t, locale } = await context()
    return deps.page(c, locale, t.offers.titleNew, offerForm(t, offerToForm(null), {}))
  })
  app.post('/offers/new', async (c) => {
    const { t, locale, config } = await context()
    return submit(
      c,
      parseOffer,
      (values, errors) =>
        deps.page(c, locale, t.offers.titleNew, offerForm(t, values, errors), 422),
      (value) => deps.catalog.saveOffer(config.tenantId, null, value),
      '/admin/offers',
    )
  })
  app.get('/offers/:id', async (c) => {
    const { t, locale, config } = await context()
    const offer = config.offers.find((o) => o.id === c.req.param('id'))
    if (!offer) return redirect(c, '/admin/offers?missing=1')
    return deps.page(c, locale, t.offers.titleEdit, offerForm(t, offerToForm(offer), {}))
  })
  app.post('/offers/:id', async (c) => {
    const { t, locale, config } = await context()
    return submit(
      c,
      parseOffer,
      (values, errors) =>
        deps.page(c, locale, t.offers.titleEdit, offerForm(t, values, errors), 422),
      (value) => deps.catalog.saveOffer(config.tenantId, c.req.param('id'), value),
      '/admin/offers',
    )
  })

  return app
}
