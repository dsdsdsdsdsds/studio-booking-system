import { DAY, HOUR, MINUTE, toZonedParts } from '@studio-booking/core'
import type { EpochMs } from '@studio-booking/core'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { html } from 'hono/html'
import { LOCALES, localized } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import { manageUrl } from '../mail/delivery'
import { formatAppointment, formatDate, formatMoney, formatTime } from '../mail/format'
import type { MailSettings } from '../mail/templates'
import type { RequestRecord } from '../requests/repository'
import { appointmentsToMakeUp } from '../requests/series'
import { MAX_SERIES_LENGTH, RequestError, bookForCustomer, bookMakeUp } from '../requests/service'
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
    'Free times according to your calendars and the studios, without the usual lead time. Tick one time – or several: they then form a series with one confirmation and one invoice.',
  selected: 'Already chosen in other weeks',
  next: 'Continue',
  chooseOne: 'Please tick at least one time.',
  tooMany: (max: number) => `At most ${max} appointments can be booked in one go.`,
  appointments: 'Appointments',
  total: 'Total',
  seriesNote: (days: number) =>
    `These appointments form a series: one confirmation, one invoice for the total. The series is not refunded; an appointment cancelled at least ${days} days before it is made up for, a later cancellation forfeits it.`,
  goodToKnow: [
    'The list of free times is an aid, not a barrier: if somebody else took the room in the meantime, you will notice it in the studio’s system, not here.',
    'If you save without having booked the room in the studio, the customer receives a confirmation all the same. The system cannot prevent that.',
    'Checked when saving: the time lies ahead and does not collide with your other confirmed appointments, travel time between locations included.',
  ],
  makeUp: {
    title: 'Book a make-up appointment',
    intro: (reference: string, name: string, count: number) =>
      `For series ${reference} of ${name}: ${count} appointment(s) still to be made up for. Choose the new time. It is not billed again; the customer receives a confirmation for it.`,
    save: 'Book and send the confirmation',
    none: 'No appointment of this series is to be made up for (any more).',
  },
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
    'Book the rooms in the studio’s system first. Saving sends the confirmation to the customer right away; calendars are not checked again.',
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
    slot_unavailable: 'These times cannot be booked (any more). Nothing was booked.',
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
    'Freie Zeiten gemäss deinen Kalendern und den Studios, ohne den üblichen Vorlauf. Kreuze eine Zeit an – oder mehrere: Sie bilden dann eine Serie mit einer Zusage und einer Rechnung.',
  selected: 'Bereits gewählt in anderen Wochen',
  next: 'Weiter',
  chooseOne: 'Bitte kreuze mindestens eine Zeit an.',
  tooMany: (max) => `Es lassen sich höchstens ${max} Termine auf einmal buchen.`,
  appointments: 'Termine',
  total: 'Total',
  seriesNote: (days) =>
    `Diese Termine bilden eine Serie: eine Zusage, eine Rechnung über das Total. Die Serie wird nicht zurückerstattet; ein Termin, der mindestens ${days} Tage vorher abgesagt wird, wird nachgeholt, bei einer späteren Absage verfällt er.`,
  goodToKnow: [
    'Die Liste der freien Zeiten ist eine Hilfe, keine Schranke: Hat jemand anderes den Raum inzwischen genommen, merkst du es im System des Studios, nicht hier.',
    'Speicherst du, ohne den Raum im Studio gebucht zu haben, erhält der Kunde trotzdem eine Zusage. Das System kann das nicht verhindern.',
    'Geprüft wird beim Speichern: Die Zeit liegt in der Zukunft und kollidiert nicht mit deinen anderen bestätigten Terminen, inklusive Reisezeit zwischen den Standorten.',
  ],
  makeUp: {
    title: 'Ersatztermin buchen',
    intro: (reference, name, count) =>
      `Für die Serie ${reference} von ${name}: noch ${count} Termin(e) nachzuholen. Wähle die neue Zeit. Sie wird nicht nochmals verrechnet; der Kunde erhält dafür eine Zusage.`,
    save: 'Buchen und Zusage senden',
    none: 'Von dieser Serie ist kein Termin (mehr) nachzuholen.',
  },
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
    'Buche die Räume zuerst im System des Studios. Mit dem Speichern geht die Zusage sofort an den Kunden; die Kalender werden nicht nochmals geprüft.',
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
    slot_unavailable: 'Diese Zeiten können nicht (mehr) gebucht werden. Es wurde nichts gebucht.',
  },
}

const TEXTS: Record<Locale, typeof en> = { en, de }
type Texts = typeof en
type FormValues = Record<string, string>

/** Title for the links on the settings pages. */
export function bookingTitle(locale: Locale): string {
  return TEXTS[locale].title
}

/** Where the operator books an appointment to make up for a cancelled one of a series. */
export function makeUpPath(seriesId: string): string {
  return `/admin/book?series=${encodeURIComponent(seriesId)}`
}

/** `YYYY-MM-DD` of an instant in the given time zone. */
function dayOf(instant: EpochMs, timezone: string): string {
  const p = toZonedParts(instant, timezone)
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

type Location = TenantConfig['locations'][number]
type Studio = Location['studios'][number]

/** A time the operator ticked, as carried from the list of free times to the form. */
interface Choice {
  /** As it travels in the forms: `location|start|studio|room`. */
  value: string
  location: Location
  studio: Studio
  room: Studio['rooms'][number]
  start: EpochMs
}

const slotValue = (location: string, start: EpochMs, studio: string, room: string) =>
  `${location}|${new Date(start).toISOString()}|${studio}|${room}`

/** The ticked times that (still) make sense, earliest first, each time only once. */
function readChoices(config: TenantConfig, values: string[], now: EpochMs): Choice[] {
  const choices = new Map<number, Choice>()
  for (const value of values) {
    const [slug = '', iso = '', studioId = '', roomId = ''] = value.split('|')
    const location = config.locations.find((l) => l.slug === slug && l.status === 'active')
    const studio = location?.studios.find((s) => s.id === studioId)
    const room = studio?.rooms.find((r) => r.id === roomId)
    const start = Date.parse(iso)
    if (location && studio && room && !Number.isNaN(start) && start > now) {
      choices.set(start, { value, location, studio, room, start })
    }
  }
  return [...choices.values()].sort((a, b) => a.start - b.start)
}

/**
 * The operator books for a customer (e.g. agreed on the phone): choose an offer, tick one or
 * several of the free times, enter the customer – everything is confirmed at once; several
 * times form a series. The same pages book the appointment that makes up for a cancelled one of
 * a series. Opening the pages changes nothing; only the last button books.
 */
export function bookingRoutes(deps: BookingRoutesDeps) {
  const offerLabel = (t: Texts, offer: OfferConfig, locale: Locale) =>
    `${localized(offer.name, offer.nameI18n, locale)} (${offer.durationMinutes} ${t.minutes}, ${formatMoney(
      offer.priceRappen,
      offer.currency,
    )})${offer.bookable ? '' : ` – ${t.notInForm}`}`

  /** The series an appointment is to be made up for, with what the pages need to know. */
  const loadMakeUp = async (config: TenantConfig, seriesId: string | undefined) => {
    if (!seriesId) return null
    const series = await deps.service.requests.listSeries(config.tenantId, seriesId)
    const lead: RequestRecord | undefined = series.find((r) => r.id === seriesId) ?? series[0]
    const offer = config.offers.find((o) => o.id === lead?.offerId)
    if (!lead || !offer) return null
    return { seriesId, lead, offer, open: appointmentsToMakeUp(series) }
  }

  const hidden = (name: string, value: string) =>
    html`<input type="hidden" name="${name}" value="${value}" />`

  const appointmentList = (t: Texts, locale: Locale, offer: OfferConfig, choices: Choice[]) =>
    html`<h2>${t.appointments} (${choices.length})</h2>
      ${choices.map(
        (choice) =>
          html`<div class="card">
            <strong
              >${formatAppointment(
                choice.start,
                choice.start + offer.durationMinutes * MINUTE,
                choice.location.timezone,
                locale,
              )}</strong
            ><br />
            ${choice.location.name} · ${choice.studio.name}, ${choice.room.name}
            ${
              choice.studio.bookingPortalUrl
                ? html`<br /><span class="muted"
                      >${t.labels.portal}: ${choice.studio.bookingPortalUrl}</span
                    >`
                : ''
            }
          </div>`,
      )}`

  const notes = (t: Texts) =>
    html`<p class="notice">${t.bookFirst}</p>
      <ul class="hint">
        ${t.goodToKnow.map((note) => html`<li>${note}</li>`)}
      </ul>`

  const formPage = (
    t: Texts,
    locale: Locale,
    config: TenantConfig,
    offer: OfferConfig,
    choices: Choice[],
    values: FormValues,
    errors: Partial<Record<keyof Texts['errors'], string>>,
    failed: string | null,
  ): Page =>
    html`${failed ? html`<p class="notice error">${failed}</p>` : ''}
      ${appointmentList(t, locale, offer, choices)}
      <dl>
        ${row(t.labels.offer, localized(offer.name, offer.nameI18n, locale))}
        ${row(
          choices.length > 1 ? t.total : t.labels.price,
          formatMoney(offer.priceRappen * choices.length, offer.currency),
        )}
      </dl>
      ${choices.length > 1 ? html`<p>${t.seriesNote(config.seriesCancellationDays)}</p>` : ''}
      ${notes(t)}
      <form method="post">
        ${hidden('offer', offer.slug)} ${choices.map((choice) => hidden('slot', choice.value))}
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
      <p><a href="/admin/book?offer=${offer.slug}">${t.otherTime}</a></p>`

  const makeUpPage = (
    t: Texts,
    locale: Locale,
    makeUp: NonNullable<Awaited<ReturnType<typeof loadMakeUp>>>,
    choice: Choice,
    failed: string | null,
  ): Page =>
    html`${failed ? html`<p class="notice error">${failed}</p>` : ''}
      <p>${t.makeUp.intro(makeUp.lead.reference, makeUp.lead.customerName ?? '–', makeUp.open)}</p>
      ${appointmentList(t, locale, makeUp.offer, [choice])} ${notes(t)}
      <form method="post">
        ${hidden('series', makeUp.seriesId)} ${hidden('slot', choice.value)}
        <button type="submit">${t.makeUp.save}</button>
      </form>
      <p><a href="${makeUpPath(makeUp.seriesId)}">${t.otherTime}</a></p>`

  const failure = (t: Texts, error: unknown): string => {
    if (error instanceof RequestError && error.code === 'conflict') return t.failed.conflict
    if (error instanceof RequestError && error.code === 'not_open') return t.makeUp.none
    if (error instanceof RequestError) return t.failed.slot_unavailable
    throw error
  }
  const toRequest = (c: Context, request: RequestRecord) => {
    deps.onMailQueued?.()
    const url = manageUrl(request, deps)
    return c.redirect(url.slice(url.indexOf('/a/')), 303)
  }

  return new Hono()
    .get('/book', async (c) => {
      const { config, locale } = await deps.load()
      const t = TEXTS[locale]
      const now = deps.service.now()
      const makeUp = await loadMakeUp(config, c.req.query('series'))
      const offer = makeUp?.offer ?? config.offers.find((o) => o.slug === c.req.query('offer'))
      const title = makeUp ? t.makeUp.title : t.title
      const chooser = makeUp
        ? html`<p>
            ${
              makeUp.open > 0
                ? t.makeUp.intro(
                    makeUp.lead.reference,
                    makeUp.lead.customerName ?? '–',
                    makeUp.open,
                  )
                : t.makeUp.none
            }
          </p>`
        : html`<p>${t.intro}</p>
            ${
              config.offers.length === 0
                ? html`<p class="muted">${t.noOffers}</p>`
                : html`<form method="get">
                    ${selectInput(
                      'offer',
                      t.offer,
                      config.offers.map((o): [string, string] => [
                        o.slug,
                        offerLabel(t, o, locale),
                      ]),
                      offer?.slug ?? '',
                    )}
                    <button type="submit" class="secondary">${t.show}</button>
                  </form>`
            }`
      if (!offer || (makeUp && makeUp.open === 0)) return deps.page(c, locale, title, chooser)

      const today = dayOf(now, config.timezone)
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

      // What was ticked before, in this week or another one; it travels along in the form.
      const chosen = readChoices(config, c.req.queries('slot') ?? [], now)
      const shown = new Set(slots.map((s) => s.start))
      const elsewhere = chosen.filter((choice) => !shown.has(choice.start))
      const isChosen = (startOfSlot: EpochMs) =>
        chosen.some((choice) => choice.start === startOfSlot)
      const base = makeUp ? makeUpPath(makeUp.seriesId) : `/admin/book?offer=${offer.slug}`
      const failed =
        c.req.query('failed') === 'none'
          ? t.chooseOne
          : c.req.query('failed') === 'many'
            ? t.tooMany(MAX_SERIES_LENGTH)
            : null

      const times = (pick: (slot: (typeof slots)[number], location: Location) => Page): Page =>
        html`${byDay.size === 0 ? html`<p class="muted">${t.noTimes}</p>` : ''}
        ${[...byDay].map(
          ([day, ofDay]) =>
            html`<h3>${day}</h3>
              ${locations
                .filter((l) => ofDay.some((s) => s.locationId === l.id))
                .map(
                  (l) =>
                    html`<p>
                      <span class="muted">${l.name}</span><br />
                      ${ofDay.filter((s) => s.locationId === l.id).map((s) => pick(s, l))}
                    </p>`,
                )}`,
        )}`

      if (makeUp) {
        // One appointment replaces one: a plain link per time.
        return deps.page(
          c,
          locale,
          title,
          html`${chooser}
            <nav>
              <a href="${base}&from=${shift(-7)}">${t.earlier}</a>
              <a href="${base}&from=${shift(7)}">${t.later}</a>
            </nav>
            ${times(
              (s, l) =>
                html`<a
                    href="/admin/book/new?${new URLSearchParams({
                      series: makeUp.seriesId,
                      slot: slotValue(l.slug, s.start, s.studioId, s.roomId),
                    }).toString()}"
                    >${formatTime(s.start, l.timezone)}</a
                  >
                  · `,
            )}`,
        )
      }
      return deps.page(
        c,
        locale,
        title,
        html`${chooser} ${failed ? html`<p class="notice error">${failed}</p>` : ''}
          <p>${t.timesHint}</p>
          <form method="get">
            ${hidden('offer', offer.slug)}
            ${
              elsewhere.length > 0
                ? html`<h3>${t.selected}</h3>
                    ${elsewhere.map(
                      (choice) =>
                        html`<label class="check"
                            ><input type="checkbox" name="slot" value="${choice.value}" checked />
                            ${formatAppointment(
                              choice.start,
                              choice.start + offer.durationMinutes * MINUTE,
                              choice.location.timezone,
                              locale,
                            )},
                            ${choice.location.name}</label
                          ><br />`,
                    )}`
                : ''
            }
            <div class="actions">
              <button type="submit" class="link" name="from" value="${shift(-7)}">
                ${t.earlier}
              </button>
              <button type="submit" class="link" name="from" value="${shift(7)}">${t.later}</button>
            </div>
            ${times((s, l) => {
              const value = slotValue(l.slug, s.start, s.studioId, s.roomId)
              return isChosen(s.start)
                ? html`<label class="check"
                    ><input type="checkbox" name="slot" value="${value}" checked />
                    ${formatTime(s.start, l.timezone)}</label
                  > `
                : html`<label class="check"
                    ><input type="checkbox" name="slot" value="${value}" />
                    ${formatTime(s.start, l.timezone)}</label
                  > `
            })}
            <button type="submit" formaction="/admin/book/new">${t.next}</button>
          </form>`,
      )
    })
    .get('/book/new', async (c) => {
      const { config, locale } = await deps.load()
      const t = TEXTS[locale]
      const choices = readChoices(config, c.req.queries('slot') ?? [], deps.service.now())
      const makeUp = await loadMakeUp(config, c.req.query('series'))
      if (makeUp) {
        const [choice] = choices
        if (!choice || makeUp.open === 0) return c.redirect(makeUpPath(makeUp.seriesId), 303)
        return deps.page(c, locale, t.makeUp.title, makeUpPage(t, locale, makeUp, choice, null))
      }
      const offer = config.offers.find((o) => o.slug === c.req.query('offer'))
      if (!offer) return c.redirect('/admin/book', 303)
      const back = `/admin/book?${new URLSearchParams([
        ['offer', offer.slug],
        ...choices.map((choice): [string, string] => ['slot', choice.value]),
      ]).toString()}`
      if (choices.length === 0) return c.redirect(`${back}&failed=none`, 303)
      if (choices.length > MAX_SERIES_LENGTH) return c.redirect(`${back}&failed=many`, 303)
      return deps.page(
        c,
        locale,
        t.title,
        formPage(t, locale, config, offer, choices, {}, {}, null),
      )
    })
    .post('/book/new', async (c) => {
      const { config, locale } = await deps.load()
      const t = TEXTS[locale]
      const body = await c.req.parseBody({ all: true })
      const values: FormValues = {}
      for (const [name, value] of Object.entries(body)) {
        if (typeof value === 'string') values[name] = value
      }
      const ticked = [body.slot ?? []].flat().filter((v): v is string => typeof v === 'string')
      const choices = readChoices(config, ticked, deps.service.now())
      const slots = choices.map((choice) => ({
        location: choice.location.slug,
        start: choice.start,
        studioId: choice.studio.id,
        roomId: choice.room.id,
      }))

      const makeUp = await loadMakeUp(config, values.series)
      if (makeUp) {
        const [choice] = choices
        if (!choice) return c.redirect(makeUpPath(makeUp.seriesId), 303)
        try {
          const request = await bookMakeUp(deps.service, {
            tenantSlug: deps.tenantSlug,
            seriesId: makeUp.seriesId,
            slot: slots[0]!,
          })
          return toRequest(c, request)
        } catch (error) {
          const failed = failure(t, error)
          return deps.page(
            c,
            locale,
            t.makeUp.title,
            makeUpPage(t, locale, makeUp, choice, failed),
            422,
          )
        }
      }

      const offer = config.offers.find((o) => o.slug === values.offer)
      if (!offer || choices.length === 0 || choices.length !== ticked.length) {
        return c.redirect('/admin/book', 303)
      }
      const name = nameField.safeParse(values.name ?? '')
      const email = emailField.safeParse(values.email ?? '')
      const phoneText = (values.phone ?? '').trim()
      const phone = phoneText === '' ? null : phoneField.safeParse(phoneText)
      const note = (values.note ?? '').trim()
      const customerLocale = LOCALES.find((l) => l === values.locale) ?? locale
      const errors: Partial<Record<keyof Texts['errors'], string>> = {
        ...(name.success ? {} : { name: t.errors.name }),
        ...(email.success ? {} : { email: t.errors.email }),
        ...(phone === null || phone.success ? {} : { phone: t.errors.phone }),
        ...(note.length <= 2000 ? {} : { note: t.errors.note }),
      }
      const again = (failed: string | null) =>
        deps.page(
          c,
          locale,
          t.title,
          formPage(t, locale, config, offer, choices, values, errors, failed),
          422,
        )
      if (!name.success || !email.success || Object.keys(errors).length > 0) return again(null)

      try {
        const booked = await bookForCustomer(deps.service, {
          tenantSlug: deps.tenantSlug,
          offer: offer.slug,
          slots,
          name: name.data,
          email: email.data,
          ...(phone?.success ? { phone: phone.data } : {}),
          locale: customerLocale,
          ...(note ? { message: note } : {}),
        })
        return toRequest(c, booked[0]!)
      } catch (error) {
        return again(failure(t, error))
      }
    })
}
