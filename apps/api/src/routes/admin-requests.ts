import { Hono } from 'hono'
import type { Context } from 'hono'
import { html } from 'hono/html'
import { localized } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import { manageUrl } from '../mail/delivery'
import { formatAppointment, formatDeadline, formatMoney } from '../mail/format'
import type { MailSettings } from '../mail/templates'
import type { PaymentState, Payments } from '../payment/payments'
import type { RequestRecord, RequestsRepository } from '../requests/repository'
import type { TenantConfig } from '../slots/repository'
import type { Page } from './pages'

/** What the settings pages provide to the overview of requests. */
export interface RequestsOverviewDeps {
  requests: RequestsRepository
  payment: Payments
  mail: MailSettings
  linkSecret: string
  now: () => number
  load: () => Promise<{ config: TenantConfig; locale: Locale }>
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
  answerBy: (deadline: string) => `Answer by ${deadline}`,
  overdue: 'Deadline passed – expires shortly',
  customerBy: (deadline: string) => `Customer can answer until ${deadline}`,
  payment: { open: 'not paid yet', paid: 'paid', via_studio: 'paid through the studio' },
  cancelledLate: 'cancelled too late',
  anonymous: 'Name removed',
  minutes: 'min',
  open: 'Open',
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
  answerBy: (deadline) => `Antwort bis ${deadline}`,
  overdue: 'Frist abgelaufen – verfällt in Kürze',
  customerBy: (deadline) => `Kunde kann bis ${deadline} antworten`,
  payment: { open: 'noch nicht bezahlt', paid: 'bezahlt', via_studio: 'Bezahlung über das Studio' },
  cancelledLate: 'zu spät abgesagt',
  anonymous: 'Name entfernt',
  minutes: 'Min.',
  open: 'Öffnen',
}

const TEXTS: Record<Locale, typeof en> = { en, de }

/** Title for the navigation of the settings pages. */
export function requestsTitle(locale: Locale): string {
  return TEXTS[locale].title
}

/**
 * Overview of open and upcoming requests (Pflichtenheft A4): what waits for the operator
 * (sorted by deadline), what waits for the customer, the appointments ahead and what is still
 * to be paid. Read-only; every entry links to the operator's page of that request.
 */
export function requestsOverviewRoutes(deps: RequestsOverviewDeps) {
  return new Hono().get('/requests', async (c) => {
    const { config, locale } = await deps.load()
    const t = TEXTS[locale]
    const now = deps.now()
    const owing = await deps.payment.owing(config.tenantId)
    const all = await deps.requests.listCurrent(config.tenantId, now, owing)

    const states = new Map<string, PaymentState>()
    for (const request of all) {
      const offer = config.offers.find((o) => o.id === request.offerId)
      const location = config.locations.find((l) => l.id === request.locationId)
      if (offer && location) {
        states.set(request.id, await deps.payment.state({ config, request, offer, location, now }))
      }
    }

    const byDeadline = (a: RequestRecord, b: RequestRecord) =>
      (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity)
    const waiting = all.filter((r) => r.status === 'requested').sort(byDeadline)
    const proposed = all.filter((r) => r.status === 'alternative_proposed').sort(byDeadline)
    const upcoming = all.filter((r) => r.status === 'confirmed' && r.endsAt > now)
    // Past appointments and late cancellations whose payment is still open.
    const unpaid = all.filter((r) => !upcoming.includes(r) && states.get(r.id) === 'open')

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
      const late = request.status === 'cancelled' ? `${t.cancelledLate}, ` : ''
      return state && state !== 'none' ? `${late}${t.payment[state]}` : null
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
      html`<p>${t.intro}</p>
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
        }`,
    )
  })
}
