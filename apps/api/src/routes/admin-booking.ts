import { DAY, HOUR, toZonedParts } from '@studio-booking/core'
import type { EpochMs } from '@studio-booking/core'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { html } from 'hono/html'
import type { FormValues } from '../admin/forms'
import { LOCALES, localized } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import { manageUrl } from '../mail/delivery'
import { formatAppointment, formatDate, formatMoney, formatTime } from '../mail/format'
import type { MailSettings } from '../mail/templates'
import { RequestError, bookForCustomer } from '../requests/service'
import type { RequestsServiceDeps } from '../requests/service'
import type { OfferConfig, TenantConfig } from '../slots/repository'
import { SlotsQueryError, parseBound, searchSlots } from '../slots/service'
import { row, selectInput, textInput } from './pages'
import type { Page } from './pages'
import { emailField, nameField, phoneField } from './requests.schema'

/** What the settings pages provide to the page for booking on a customer's behalf. */
export interface BookingRoutesDeps {
  service: RequestsServiceDeps
  tenantSlug: string
  mail: MailSettings
  linkSecret: string
  /** Called after a booking, so that the confirmation goes out at once. */
  onMailQueued?: (() => void) | undefined
  load: () => Promise<{ config: TenantConfig; locale: Locale }>
  page: (
    c: Context,
    locale: Locale,
    title: string,
    body: Page,
    status?: 200 | 404 | 422,
  ) => Response | Promise<Response>
  formValues: (c: Context) => Promise<FormValues>
}

/** Wording of the page for booking on a customer's behalf, per language. */
const en = {
  title: 'Book for a customer',
  intro:
    'Enter an appointment yourself, for example after a phone call. It is confirmed at once and the customer receives the confirmation with the calendar entry, the payment details and their link to cancel.',
  offer: 'Offer',
  notInForm: 'not shown in the form',
  show: 'Show free times',
  timesHint:
    'Free times according to your calendars and the studios, without the usual lead time. Choose one.',
  noTimes: 'No free times in this week.',
  noOffers: 'There is no offer yet.',
  earlier: '← Earlier',
  later: 'Later →',
  minutes: 'min',
  labels: {
    when: 'Time',
    offer: 'Offer',
    price: 'Price',
    location: 'Location',
    studio: 'Studio',
    portal: 'Booking portal',
  },
  bookFirst:
    'Book the room in the studio’s system first. Saving sends the confirmation to the customer right away; calendars are not checked again.',
  name: 'Name of the customer',
  email: 'E-mail of the customer',
  phone: 'Phone (optional)',
  language: 'Language of the e-mails to the customer',
  languages: { en: 'English', de: 'German' } as Record<Locale, string>,
  note: 'Note (only you see it, optional)',
  save: 'Book and send the confirmation',
  otherTime: 'Choose another time',
  errors: {
    name: 'Please enter the name.',
    email: 'Please enter a valid e-mail address.',
    phone: 'Please enter a valid phone number or leave the field empty.',
    note: 'The note is too long (2000 characters at most).',
  },
  failed: {
    conflict:
      'Another confirmed appointment is in the way (travel time between locations included). Nothing was booked.',
    slot_unavailable: 'This time cannot be booked (any more). Nothing was booked.',
  },
}

const de: typeof en = {
  title: 'Für einen Kunden buchen',
  intro:
    'Erfasse einen Termin selbst, zum Beispiel nach einem Telefonat. Er ist sofort bestätigt, und der Kunde erhält die Zusage mit Kalendereintrag, Zahlungsinformationen und seinem Link zum Absagen.',
  offer: 'Angebot',
  notInForm: 'nicht im Formular',
  show: 'Freie Zeiten anzeigen',
  timesHint:
    'Freie Zeiten gemäss deinen Kalendern und den Studios, ohne den üblichen Vorlauf. Wähle eine aus.',
  noTimes: 'Keine freien Zeiten in dieser Woche.',
  noOffers: 'Es gibt noch kein Angebot.',
  earlier: '← Früher',
  later: 'Später →',
  minutes: 'Min.',
  labels: {
    when: 'Zeit',
    offer: 'Angebot',
    price: 'Preis',
    location: 'Standort',
    studio: 'Studio',
    portal: 'Buchungsportal',
  },
  bookFirst:
    'Buche den Raum zuerst im System des Studios. Mit dem Speichern geht die Zusage sofort an den Kunden; die Kalender werden nicht nochmals geprüft.',
  name: 'Name des Kunden',
  email: 'E-Mail des Kunden',
  phone: 'Telefon (optional)',
  language: 'Sprache der E-Mails an den Kunden',
  languages: { en: 'Englisch', de: 'Deutsch' },
  note: 'Notiz (siehst nur du, optional)',
  save: 'Buchen und Zusage senden',
  otherTime: 'Andere Zeit wählen',
  errors: {
    name: 'Bitte gib den Namen ein.',
    email: 'Bitte gib eine gültige E-Mail-Adresse ein.',
    phone: 'Bitte gib eine gültige Telefonnummer ein oder lass das Feld leer.',
    note: 'Die Notiz ist zu lang (höchstens 2000 Zeichen).',
  },
  failed: {
    conflict:
      'Ein anderer bestätigter Termin steht im Weg (inklusive Reisezeit zwischen den Standorten). Es wurde nichts gebucht.',
    slot_unavailable: 'Diese Zeit kann nicht (mehr) gebucht werden. Es wurde nichts gebucht.',
  },
}

const TEXTS: Record<Locale, typeof en> = { en, de }

/** Title for the links on the settings pages. */
export function bookingTitle(locale: Locale): string {
  return TEXTS[locale].title
}

/** `YYYY-MM-DD` of an instant in the given time zone. */
function dayOf(instant: EpochMs, timezone: string): string {
  const p = toZonedParts(instant, timezone)
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

/** The time the operator chose, as carried from the list of free times to the form. */
interface Choice {
  offer: OfferConfig
  location: TenantConfig['locations'][number]
  studio: TenantConfig['locations'][number]['studios'][number]
  room: TenantConfig['locations'][number]['studios'][number]['rooms'][number]
  start: EpochMs
}

function readChoice(config: TenantConfig, values: FormValues, now: EpochMs): Choice | null {
  const offer = config.offers.find((o) => o.slug === values.offer)
  const location = config.locations.find((l) => l.slug === values.location)
  const studio = location?.studios.find((s) => s.id === values.studio)
  const room = studio?.rooms.find((r) => r.id === values.room)
  const start = Date.parse(values.start ?? '')
  if (!offer || !location || !studio || !room || Number.isNaN(start) || start <= now) return null
  return { offer, location, studio, room, start }
}

/**
 * The operator books an appointment for a customer (e.g. agreed on the phone): choose an offer,
 * pick one of the free times, enter the customer – the appointment is confirmed at once.
 * Opening the pages changes nothing; only the last button books.
 */
export function bookingRoutes(deps: BookingRoutesDeps) {
  const offerLabel = (t: typeof en, offer: OfferConfig, locale: Locale) =>
    `${localized(offer.name, offer.nameI18n, locale)} (${offer.durationMinutes} ${t.minutes}, ${formatMoney(
      offer.priceRappen,
      offer.currency,
    )})${offer.bookable ? '' : ` – ${t.notInForm}`}`

  const formPage = (
    t: typeof en,
    locale: Locale,
    choice: Choice,
    values: FormValues,
    errors: Partial<Record<keyof typeof en.errors, string>>,
    failed: string | null,
  ): Page => {
    const end = choice.start + choice.offer.durationMinutes * 60_000
    const hidden = (name: string, value: string) =>
      html`<input type="hidden" name="${name}" value="${value}" />`
    return html`${failed ? html`<p class="notice error">${failed}</p>` : ''}
      <dl>
        ${row(t.labels.when, formatAppointment(choice.start, end, choice.location.timezone, locale))}
        ${row(t.labels.offer, localized(choice.offer.name, choice.offer.nameI18n, locale))}
        ${row(t.labels.price, formatMoney(choice.offer.priceRappen, choice.offer.currency))}
        ${row(t.labels.location, choice.location.name)}
        ${row(t.labels.studio, `${choice.studio.name}, ${choice.room.name}`)}
        ${row(t.labels.portal, choice.studio.bookingPortalUrl)}
      </dl>
      <p class="notice">${t.bookFirst}</p>
      <form method="post">
        ${hidden('offer', choice.offer.slug)} ${hidden('location', choice.location.slug)}
        ${hidden('start', new Date(choice.start).toISOString())}
        ${hidden('studio', choice.studio.id)} ${hidden('room', choice.room.id)}
        ${textInput('name', t.name, values.name ?? '', { error: errors.name })}
        ${textInput('email', t.email, values.email ?? '', { error: errors.email })}
        ${textInput('phone', t.phone, values.phone ?? '', { error: errors.phone })}
        ${selectInput(
          'locale',
          t.language,
          LOCALES.map((l): [string, string] => [l, t.languages[l]]),
          values.locale ?? locale,
        )}
        ${textInput('note', t.note, values.note ?? '', { error: errors.note })}
        <button type="submit">${t.save}</button>
      </form>
      <p><a href="/admin/book?offer=${choice.offer.slug}">${t.otherTime}</a></p>`
  }

  return new Hono()
    .get('/book', async (c) => {
      const { config, locale } = await deps.load()
      const t = TEXTS[locale]
      const offer = config.offers.find((o) => o.slug === c.req.query('offer'))
      const chooser = html`<p>${t.intro}</p>
        ${
          config.offers.length === 0
            ? html`<p class="muted">${t.noOffers}</p>`
            : html`<form method="get">
                ${selectInput(
                  'offer',
                  t.offer,
                  config.offers.map((o): [string, string] => [o.slug, offerLabel(t, o, locale)]),
                  offer?.slug ?? '',
                )}
                <button type="submit" class="secondary">${t.show}</button>
              </form>`
        }`
      if (!offer) return deps.page(c, locale, t.title, chooser)

      const today = dayOf(deps.service.now(), config.timezone)
      const start = (() => {
        try {
          return parseBound(c.req.query('from') ?? today, config.timezone, 'from')
        } catch {
          return parseBound(today, config.timezone, 'from')
        }
      })()
      let found: Awaited<ReturnType<typeof searchSlots>> | null = null
      try {
        found = await searchSlots(
          deps.service,
          { tenantSlug: deps.tenantSlug, offer: offer.slug },
          () => ({ start, end: start + 7 * DAY }),
          { operator: true },
        )
      } catch (error) {
        // A week entirely in the past or beyond the horizon simply has no free times.
        if (!(error instanceof SlotsQueryError)) throw error
      }
      const slots = found?.slots ?? []
      const locations = found?.locations ?? []
      const byDay = new Map<string, typeof slots>()
      for (const slot of slots) {
        const zone = locations.find((l) => l.id === slot.locationId)?.timezone ?? config.timezone
        const day = formatDate(slot.start, zone, locale)
        byDay.set(day, [...(byDay.get(day) ?? []), slot])
      }
      const shift = (days: number) => dayOf(start + days * DAY + 12 * HOUR, config.timezone)
      const link = (slot: (typeof slots)[number], location: string) =>
        `/admin/book/new?${new URLSearchParams({
          offer: offer.slug,
          location,
          start: new Date(slot.start).toISOString(),
          studio: slot.studioId,
          room: slot.roomId,
        }).toString()}`
      return deps.page(
        c,
        locale,
        t.title,
        html`${chooser}
          <p>${t.timesHint}</p>
          <nav>
            <a href="/admin/book?offer=${offer.slug}&from=${shift(-7)}">${t.earlier}</a>
            <a href="/admin/book?offer=${offer.slug}&from=${shift(7)}">${t.later}</a>
          </nav>
          ${byDay.size === 0 ? html`<p class="muted">${t.noTimes}</p>` : ''}
          ${[...byDay].map(
            ([day, ofDay]) =>
              html`<h3>${day}</h3>
                ${locations
                  .filter((l) => ofDay.some((s) => s.locationId === l.id))
                  .map(
                    (l) =>
                      html`<p>
                        <span class="muted">${l.name}</span><br />
                        ${ofDay
                          .filter((s) => s.locationId === l.id)
                          .map(
                            (s) =>
                              html`<a href="${link(s, l.slug)}"
                                  >${formatTime(s.start, l.timezone)}</a
                                >
                                · `,
                          )}
                      </p>`,
                  )}`,
          )}`,
      )
    })
    .get('/book/new', async (c) => {
      const { config, locale } = await deps.load()
      const choice = readChoice(config, c.req.query(), deps.service.now())
      if (!choice) return c.redirect('/admin/book', 303)
      const t = TEXTS[locale]
      return deps.page(c, locale, t.title, formPage(t, locale, choice, {}, {}, null))
    })
    .post('/book/new', async (c) => {
      const { config, locale } = await deps.load()
      const values = await deps.formValues(c)
      const choice = readChoice(config, values, deps.service.now())
      if (!choice) return c.redirect('/admin/book', 303)
      const t = TEXTS[locale]

      const name = nameField.safeParse(values.name ?? '')
      const email = emailField.safeParse(values.email ?? '')
      const phoneText = (values.phone ?? '').trim()
      const phone = phoneText === '' ? null : phoneField.safeParse(phoneText)
      const note = (values.note ?? '').trim()
      const customerLocale = LOCALES.find((l) => l === values.locale) ?? locale
      const errors: Partial<Record<keyof typeof en.errors, string>> = {
        ...(name.success ? {} : { name: t.errors.name }),
        ...(email.success ? {} : { email: t.errors.email }),
        ...(phone === null || phone.success ? {} : { phone: t.errors.phone }),
        ...(note.length <= 2000 ? {} : { note: t.errors.note }),
      }
      const again = (failed: string | null) =>
        deps.page(c, locale, t.title, formPage(t, locale, choice, values, errors, failed), 422)
      if (!name.success || !email.success || (phone && !phone.success) || note.length > 2000) {
        return again(null)
      }

      try {
        const request = await bookForCustomer(deps.service, {
          tenantSlug: deps.tenantSlug,
          location: choice.location.slug,
          offer: choice.offer.slug,
          start: choice.start,
          studioId: choice.studio.id,
          roomId: choice.room.id,
          name: name.data,
          email: email.data,
          ...(phone ? { phone: phone.data } : {}),
          locale: customerLocale,
          ...(note ? { message: note } : {}),
        })
        deps.onMailQueued?.()
        const url = manageUrl(request, deps)
        return c.redirect(url.slice(url.indexOf('/a/')), 303)
      } catch (error) {
        if (error instanceof RequestError && error.code === 'conflict') {
          return again(t.failed.conflict)
        }
        if (error instanceof RequestError) return again(t.failed.slot_unavailable)
        throw error
      }
    })
}
