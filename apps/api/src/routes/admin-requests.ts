import { randomBytes } from 'node:crypto'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { html } from 'hono/html'
import type { AdminRepository, AdminSettings } from '../admin/repository'
import { localized } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import { manageUrl } from '../mail/delivery'
import { formatAppointment, formatDeadline, formatMoney } from '../mail/format'
import type { MailSettings } from '../mail/templates'
import type { PaymentState, Payments } from '../payment/payments'
import type { RequestRecord, RequestsRepository } from '../requests/repository'
import { appointmentsToMakeUp, loadSeries } from '../requests/series'
import type { TenantConfig } from '../slots/repository'
import { bookingTitle, makeUpPath } from './admin-booking'
import { feedUrl } from './feed'
import type { Page } from './pages'

/** What the settings pages provide to the overview of requests. */
export interface RequestsOverviewDeps {
  requests: RequestsRepository
  /** Keeps the name of the current feed link. */
  admin: AdminRepository
  payment: Payments
  mail: MailSettings
  linkSecret: string
  now: () => number
  load: () => Promise<{ config: TenantConfig; settings: AdminSettings; locale: Locale }>
  page: (c: Context, locale: Locale, title: string, body: Page) => Response | Promise<Response>
}

/** Wording of the overview of requests per language. */
const en = {
  title: 'Requests',
  intro: 'Everything that is waiting for you or still ahead. Open a request to act on it.',
  waiting: 'Waiting for your answer',
  waitingNone: 'Nothing is waiting for you.',
  proposed: 'Waiting for the customer (your proposals)',
  upcoming: 'Upcoming appointments',
  upcomingNone: 'No confirmed appointments ahead.',
  unpaid: 'Still to be paid',
  makeUp: 'To be made up for',
  makeUpCount: (count: number) =>
    count === 1 ? '1 appointment of the series' : `${count} appointments of the series`,
  bookMakeUp: 'Book a make-up appointment',
  series: (reference: string) => `Series ${reference}`,
  answerBy: (deadline: string) => `Answer by ${deadline}`,
  overdue: 'Deadline passed – expires shortly',
  customerBy: (deadline: string) => `Customer can answer until ${deadline}`,
  payment: { open: 'not paid yet', paid: 'paid', via_studio: 'paid through the studio' },
  cancelledLate: 'cancelled too late',
  cancelled: 'cancelled',
  partOfSeries: 'part of a series (paid as a whole)',
  anonymous: 'Name removed',
  minutes: 'min',
  open: 'Open',
  feed: {
    title: 'Appointments in your calendar',
    off: 'Your confirmed appointments can be offered as a calendar that you subscribe to in your calendar app (Google Calendar: «Other calendars» → «From URL»). It shows who, what and where, but no contact data.',
    on: 'Subscribe to this address in your calendar app (Google Calendar: «Other calendars» → «From URL»). Anyone who has it can read your appointments, so do not pass it on.',
    delay:
      'The calendar app decides how often it reads the address; Google Calendar can take several hours to show a change. The overview above is always current.',
    notBlocked:
      'Do not add this calendar here as a «Blocked» calendar – the system already knows these appointments.',
    address: 'Address',
    create: 'Create address',
    renew: 'New address (the old one stops working)',
    switchOff: 'Switch off',
    renewed: 'The address is new. Subscribe to it in your calendar app.',
    switchedOff: 'The calendar is switched off; the old address no longer works.',
  },
}

const de: typeof en = {
  title: 'Anfragen',
  intro:
    'Alles, was auf dich wartet oder noch bevorsteht. Öffne eine Anfrage, um sie zu bearbeiten.',
  waiting: 'Warten auf deine Antwort',
  waitingNone: 'Es wartet nichts auf dich.',
  proposed: 'Warten auf den Kunden (deine Vorschläge)',
  upcoming: 'Kommende Termine',
  upcomingNone: 'Keine bestätigten Termine in Sicht.',
  unpaid: 'Noch nicht bezahlt',
  makeUp: 'Nachzuholen',
  makeUpCount: (count) => (count === 1 ? '1 Termin der Serie' : `${count} Termine der Serie`),
  bookMakeUp: 'Ersatztermin buchen',
  series: (reference) => `Serie ${reference}`,
  answerBy: (deadline) => `Antwort bis ${deadline}`,
  overdue: 'Frist abgelaufen – verfällt in Kürze',
  customerBy: (deadline) => `Kunde kann bis ${deadline} antworten`,
  payment: { open: 'noch nicht bezahlt', paid: 'bezahlt', via_studio: 'Bezahlung über das Studio' },
  cancelledLate: 'zu spät abgesagt',
  cancelled: 'abgesagt',
  partOfSeries: 'Teil einer Serie (wird als Ganzes bezahlt)',
  anonymous: 'Name entfernt',
  minutes: 'Min.',
  open: 'Öffnen',
  feed: {
    title: 'Termine in deinem Kalender',
    off: 'Deine bestätigten Termine lassen sich als Kalender anbieten, den du in deiner Kalender-App abonnierst (Google Calendar: «Weitere Kalender» → «Per URL»). Er zeigt wer, was und wo, aber keine Kontaktdaten.',
    on: 'Abonniere diese Adresse in deiner Kalender-App (Google Calendar: «Weitere Kalender» → «Per URL»). Wer sie hat, kann deine Termine lesen – gib sie also nicht weiter.',
    delay:
      'Wie oft die Adresse gelesen wird, bestimmt die Kalender-App; Google Calendar zeigt eine Änderung teils erst nach mehreren Stunden. Die Übersicht oben ist immer aktuell.',
    notBlocked:
      'Trage diesen Kalender hier nicht als «Blockiert»-Kalender ein – das System kennt diese Termine bereits.',
    address: 'Adresse',
    create: 'Adresse erstellen',
    renew: 'Neue Adresse (die alte funktioniert nicht mehr)',
    switchOff: 'Ausschalten',
    renewed: 'Die Adresse ist neu. Abonniere sie in deiner Kalender-App.',
    switchedOff: 'Der Kalender ist ausgeschaltet; die alte Adresse funktioniert nicht mehr.',
  },
}

const TEXTS: Record<Locale, typeof en> = { en, de }

/** Title for the navigation of the settings pages. */
export function requestsTitle(locale: Locale): string {
  return TEXTS[locale].title
}

/**
 * Overview of open and upcoming requests (Pflichtenheft A4): what waits for the operator
 * (sorted by deadline), what waits for the customer, the appointments ahead and what is still
 * to be paid. Read-only; every entry links to the operator's page of that request. Below it the
 * operator switches the appointments feed for her calendar app on and off.
 */
export function requestsOverviewRoutes(deps: RequestsOverviewDeps) {
  const setFeed = async (id: string | null) => {
    const { config } = await deps.load()
    await deps.admin.updateSettings(config.tenantId, { calendarFeedId: id }, deps.now())
  }
  const app = new Hono()
  // A new name makes a new address; the previous one stops working at once.
  app.post('/requests/feed', async (c) => {
    await setFeed(randomBytes(16).toString('base64url'))
    return c.redirect('/admin/requests?feed=renewed', 303)
  })
  app.post('/requests/feed/off', async (c) => {
    await setFeed(null)
    return c.redirect('/admin/requests?feed=off', 303)
  })
  return app.get('/requests', async (c) => {
    const { config, settings, locale } = await deps.load()
    const t = TEXTS[locale]
    const now = deps.now()
    const owing = await deps.payment.owing(config.tenantId)
    const all = await deps.requests.listCurrent(config.tenantId, now, owing)

    const states = new Map<string, PaymentState>()
    for (const request of all) {
      const offer = config.offers.find((o) => o.id === request.offerId)
      const location = config.locations.find((l) => l.id === request.locationId)
      if (offer && location) {
        const series = await loadSeries(deps.requests, request)
        states.set(
          request.id,
          await deps.payment.state({
            config,
            request,
            offer,
            location,
            now,
            ...(series ? { series } : {}),
          }),
        )
      }
    }

    const byDeadline = (a: RequestRecord, b: RequestRecord) =>
      (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity)
    const waiting = all.filter((r) => r.status === 'requested').sort(byDeadline)
    const proposed = all.filter((r) => r.status === 'alternative_proposed').sort(byDeadline)
    const upcoming = all.filter((r) => r.status === 'confirmed' && r.endsAt > now)
    // Past appointments and late cancellations whose payment is still open.
    const unpaid = all.filter((r) => !upcoming.includes(r) && states.get(r.id) === 'open')

    // Appointments of series that were cancelled in time and not booked anew yet.
    const owedAppointments: { seriesId: string; lead: RequestRecord; count: number }[] = []
    for (const seriesId of await deps.requests.seriesWithCancellations(config.tenantId)) {
      const series = await deps.requests.listSeries(config.tenantId, seriesId)
      const count = appointmentsToMakeUp(series)
      const lead = series.find((r) => r.id === seriesId) ?? series[0]
      if (count > 0 && lead) owedAppointments.push({ seriesId, lead, count })
    }

    const card = (request: RequestRecord, note: string | null): Page => {
      const offer = config.offers.find((o) => o.id === request.offerId)
      const location = config.locations.find((l) => l.id === request.locationId)
      const studio = location?.studios.find((s) => s.id === request.studioId)
      const timezone = location?.timezone ?? config.timezone
      const url = manageUrl(request, deps)
      return html`<div class="card">
        <strong>${formatAppointment(request.startsAt, request.endsAt, timezone, locale)}</strong
        ><br />
        ${offer ? localized(offer.name, offer.nameI18n, locale) : '–'} (${request.durationMinutes}
        ${t.minutes}) · ${location?.name ?? '–'}${studio ? `, ${studio.name}` : ''}<br />
        ${request.customerName ?? t.anonymous} · ${request.reference} ·
        ${formatMoney(request.amountRappen, request.currency)}
        ${note ? html`<br /><span class="muted">${note}</span>` : ''}
        <div class="actions"><a href="${url.slice(url.indexOf('/a/'))}">${t.open}</a></div>
      </div>`
    }
    const paymentNote = (request: RequestRecord): string | null => {
      const state = states.get(request.id)
      // A series is paid as a whole, so its first request can be listed although cancelled.
      const notes = [
        ...(request.seriesId !== null ? [t.partOfSeries] : []),
        ...(request.status === 'cancelled'
          ? [request.cancellationFee ? t.cancelledLate : t.cancelled]
          : []),
        ...(state && state !== 'none' ? [t.payment[state]] : []),
      ]
      return notes.length > 0 ? notes.join(', ') : null
    }
    const deadline = (request: RequestRecord, text: (deadline: string) => string) => {
      if (request.expiresAt === null) return null
      if (request.expiresAt <= now) return t.overdue
      const location = config.locations.find((l) => l.id === request.locationId)
      return text(formatDeadline(request.expiresAt, location?.timezone ?? config.timezone, locale))
    }

    return deps.page(
      c,
      locale,
      t.title,
      html`${
          c.req.query('feed') === 'renewed'
            ? html`<p class="notice">${t.feed.renewed}</p>`
            : c.req.query('feed') === 'off'
              ? html`<p class="notice">${t.feed.switchedOff}</p>`
              : ''
        }
        <p>${t.intro}</p>
        <p><a href="/admin/book">${bookingTitle(locale)}</a></p>
        <h2>${t.waiting} (${waiting.length})</h2>
        ${
          waiting.length === 0
            ? html`<p class="muted">${t.waitingNone}</p>`
            : waiting.map((r) => card(r, deadline(r, t.answerBy)))
        }
        ${
          proposed.length > 0
            ? html`<h2>${t.proposed} (${proposed.length})</h2>
                ${proposed.map((r) => card(r, deadline(r, t.customerBy)))}`
            : ''
        }
        ${
          owedAppointments.length > 0
            ? html`<h2>${t.makeUp} (${owedAppointments.length})</h2>
                ${owedAppointments.map(
                  ({ seriesId, lead, count }) =>
                    html`<div class="card">
                      <strong>${lead.customerName ?? t.anonymous}</strong> ·
                      ${t.series(lead.reference)}<br />
                      ${t.makeUpCount(count)}
                      <div class="actions">
                        <a href="${makeUpPath(seriesId)}">${t.bookMakeUp}</a>
                      </div>
                    </div>`,
                )}`
            : ''
        }
        <h2>${t.upcoming} (${upcoming.length})</h2>
        ${
          upcoming.length === 0
            ? html`<p class="muted">${t.upcomingNone}</p>`
            : upcoming.map((r) => card(r, paymentNote(r)))
        }
        ${
          unpaid.length > 0
            ? html`<h2>${t.unpaid} (${unpaid.length})</h2>
                ${unpaid.map((r) => card(r, paymentNote(r)))}`
            : ''
        }
        <h2>${t.feed.title}</h2>
        ${
          settings.calendarFeedId === null
            ? html`<p>${t.feed.off}</p>
                <p class="hint">${t.feed.delay}</p>
                <form method="post" action="/admin/requests/feed">
                  <button type="submit" class="secondary">${t.feed.create}</button>
                </form>`
            : html`<p>${t.feed.on}</p>
                <label for="feed">${t.feed.address}</label>
                <input
                  type="text"
                  id="feed"
                  readonly
                  value="${feedUrl(settings.calendarFeedId, deps)}"
                />
                <p class="hint">${t.feed.delay} ${t.feed.notBlocked}</p>
                <div class="actions">
                  <form method="post" action="/admin/requests/feed" class="inline">
                    <button type="submit" class="link">${t.feed.renew}</button>
                  </form>
                  <form method="post" action="/admin/requests/feed/off" class="inline">
                    <button type="submit" class="link">${t.feed.switchOff}</button>
                  </form>
                </div>`
        }`,
    )
  })
}
