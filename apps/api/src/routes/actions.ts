import type { PaymentState } from '../payment/payments'
import { DAY, HOUR, toZonedParts } from '@studio-booking/core'
import type { EpochMs } from '@studio-booking/core'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { html } from 'hono/html'
import { DEFAULT_LOCALE, localized } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import { verifyManageToken } from '../links/tokens'
import { makeUpPath } from './admin-booking'
import { layout, respond, row } from './pages'
import type { Page } from './pages'
import { mailContext, paymentOf } from '../mail/delivery'
import {
  formatAppointment,
  formatDate,
  formatDeadline,
  formatMoney,
  formatTime,
} from '../mail/format'
import type { MailContext, MailSettings } from '../mail/templates'
import type { RequestStatus } from '../requests/repository'
import {
  RequestError,
  cancelRequest,
  confirmRequest,
  declineRequest,
  markRequestPaid,
  proposeAlternatives,
} from '../requests/service'
import { appointmentsToMakeUp } from '../requests/series'
import { SlotsQueryError, parseBound, searchSlots } from '../slots/service'
import type { RequestErrorCode, RequestsServiceDeps } from '../requests/service'

export interface ActionsRouteOptions extends RequestsServiceDeps {
  tenantSlug: string
  mail: MailSettings
  linkSecret: string
  /** Called after a change that queued e-mails, so that they go out right away. */
  onMailQueued?: () => void
}

/** Wording of the operator pages per language (`settings.operator_locale`). */
interface PageTexts {
  title: (reference: string) => string
  status: Record<RequestStatus, string>
  done: Record<'confirmed' | 'declined' | 'paid' | 'proposed' | 'cancelled', string>
  failed: Record<RequestErrorCode, string>
  labels: Record<
    | 'status'
    | 'offer'
    | 'date'
    | 'location'
    | 'studio'
    | 'price'
    | 'payment'
    | 'name'
    | 'email'
    | 'phone'
    | 'message'
    | 'language'
    | 'sentBy'
    | 'cancelledBy'
    | 'proposals'
    | 'answerBy',
    string
  >
  minutes: string
  payment: Record<Exclude<PaymentState, 'none'>, string>
  languages: Record<Locale, string>
  assistant: string
  byOperator: string
  series: {
    title: (reference: string) => string
    intro: (total: string) => string
    thisOne: string
    makeUpAppointment: string
    toMakeUp: (count: number) => string
    bookMakeUp: string
    forfeited: string
    willMakeUp: string
    cancelHint: string
  }
  bookStudio: string
  confirmHint: string
  confirm: string
  declineLabel: string
  decline: string
  markPaid: string
  proposeLink: string
  proposeAgain: string
  withdrawProposals: string
  proposeTitle: string
  proposeHint: string
  proposeMessage: string
  propose: string
  noTimes: string
  earlier: string
  later: string
  backToRequest: string
  cancelHint: string
  cancelMessage: string
  cancel: string
  cancelledBy: Record<'customer' | 'operator', string>
  feeDue: string
  refundDue: string
  invalidTitle: string
  invalidText: string
  tooLarge: string
}

const TEXTS: Record<Locale, PageTexts> = {
  en: {
    title: (reference) => `Request ${reference}`,
    status: {
      requested: 'Open – waiting for your answer',
      confirmed: 'Confirmed',
      declined: 'Declined',
      alternative_proposed: 'Alternative proposed',
      expired: 'Expired',
      cancelled: 'Cancelled',
    },
    done: {
      confirmed: 'The request is confirmed. The confirmation is sent to the customer by e-mail.',
      declined: 'The request is declined. The refusal is sent to the customer by e-mail.',
      paid: 'The appointment is marked as paid.',
      proposed: 'The proposals are sent to the customer by e-mail.',
      cancelled:
        'The appointment is cancelled. The customer is informed by e-mail. Remember to cancel the studio booking.',
    },
    failed: {
      conflict:
        'Not confirmed: another confirmed appointment overlaps or leaves too little travel time.',
      expired: 'Not possible: the answer deadline or the appointment has already passed.',
      not_open: 'Not possible: the request has already been processed.',
      not_found: 'This request does not exist (any more).',
      slot_unavailable: 'Not sent: one of the chosen times is no longer available.',
      invalid_alternatives: 'Please choose one to three times.',
      invalid_address: 'The address is incomplete.',
    },
    labels: {
      status: 'Status',
      offer: 'Offer',
      date: 'Date',
      location: 'Location',
      studio: 'Studio',
      price: 'Price',
      payment: 'Payment',
      name: 'Name',
      email: 'E-mail',
      phone: 'Phone',
      message: 'Message',
      language: 'Language',
      sentBy: 'Sent by',
      cancelledBy: 'Cancelled by',
      proposals: 'Proposed',
      answerBy: 'Answer by',
    },
    minutes: 'min',
    payment: { paid: 'paid', open: 'open', via_studio: 'through the studio' },
    languages: { en: 'English', de: 'German' },
    assistant: 'an AI assistant on behalf of the customer (self-declared)',
    byOperator: 'you, on behalf of the customer',
    series: {
      title: (reference) => `Series ${reference}`,
      intro: (total) =>
        `Booked and billed together: one invoice for ${total}. Payment and invoice apply to the whole series.`,
      thisOne: 'this appointment',
      makeUpAppointment: 'make-up appointment',
      toMakeUp: (count) =>
        count === 1
          ? '1 appointment is still to be made up for.'
          : `${count} appointments are still to be made up for.`,
      bookMakeUp: 'Book a make-up appointment',
      forfeited: 'Cancelled too late: the appointment is forfeited.',
      willMakeUp: 'Cancelled: the appointment is to be made up for, nothing is refunded.',
      cancelHint:
        'This appointment belongs to a series: nothing is refunded. After your cancellation it is to be made up for; you book the new time afterwards. Please cancel the studio booking yourself.',
    },
    bookStudio: 'Book the studio',
    confirmHint:
      'Have you booked the studio? On confirming, the customer receives the confirmation with the address.',
    confirm: 'Confirm',
    declineLabel: 'Message to the customer (optional, included in the refusal)',
    decline: 'Decline',
    markPaid: 'Mark as paid',
    proposeLink: 'Propose other times instead',
    proposeAgain: 'Replace the proposals with other times',
    withdrawProposals: 'Withdraw proposals and decline',
    proposeTitle: 'Propose other times',
    proposeHint:
      'Choose one to three times that are free right now. The customer gets them by e-mail and picks one; the requested time is then off the table.',
    proposeMessage: 'Message to the customer (optional)',
    propose: 'Send proposals',
    noTimes: 'No free times in this week.',
    earlier: '← Earlier',
    later: 'Later →',
    backToRequest: 'Back to the request',
    cancelHint:
      'Cancel this appointment? The customer is informed by e-mail and owes nothing. Please cancel the studio booking yourself.',
    cancelMessage: 'Message to the customer (optional, e.g. an offer of another date)',
    cancel: 'Cancel appointment',
    cancelledBy: { customer: 'the customer', operator: 'you' },
    feeDue: 'Cancelled too late: the full amount remains due.',
    refundDue: 'Already paid: please refund the amount.',
    invalidTitle: 'Invalid link',
    invalidText: 'This link is invalid or has expired.',
    tooLarge: 'Too large',
  },
  de: {
    title: (reference) => `Anfrage ${reference}`,
    status: {
      requested: 'Offen – wartet auf deine Antwort',
      confirmed: 'Bestätigt',
      declined: 'Abgelehnt',
      alternative_proposed: 'Alternative vorgeschlagen',
      expired: 'Abgelaufen',
      cancelled: 'Storniert',
    },
    done: {
      confirmed: 'Die Anfrage ist bestätigt. Die Zusage geht per E-Mail an den Kunden.',
      declined: 'Die Anfrage ist abgelehnt. Die Absage geht per E-Mail an den Kunden.',
      paid: 'Der Termin ist als bezahlt markiert.',
      proposed: 'Die Vorschläge gehen per E-Mail an den Kunden.',
      cancelled:
        'Der Termin ist storniert. Der Kunde wird per E-Mail informiert. Denk daran, die Studiobuchung zu stornieren.',
    },
    failed: {
      conflict:
        'Nicht bestätigt: Ein anderer bestätigter Termin überschneidet sich oder lässt zu wenig Reisezeit.',
      expired: 'Nicht möglich: Die Antwortfrist oder der Termin ist bereits vorbei.',
      not_open: 'Nicht möglich: Die Anfrage wurde bereits bearbeitet.',
      not_found: 'Diese Anfrage gibt es nicht (mehr).',
      slot_unavailable: 'Nicht gesendet: Eine der gewählten Zeiten ist nicht mehr frei.',
      invalid_alternatives: 'Bitte wähle eine bis drei Zeiten.',
      invalid_address: 'Die Adresse ist unvollständig.',
    },
    labels: {
      status: 'Status',
      offer: 'Angebot',
      date: 'Termin',
      location: 'Standort',
      studio: 'Studio',
      price: 'Preis',
      payment: 'Zahlung',
      name: 'Name',
      email: 'E-Mail',
      phone: 'Telefon',
      message: 'Nachricht',
      language: 'Sprache',
      sentBy: 'Gesendet von',
      cancelledBy: 'Storniert von',
      proposals: 'Vorgeschlagen',
      answerBy: 'Antwortfrist',
    },
    minutes: 'Min.',
    payment: { paid: 'bezahlt', open: 'offen', via_studio: 'über das Studio' },
    languages: { en: 'Englisch', de: 'Deutsch' },
    assistant: 'einem KI-Assistenten im Auftrag des Kunden (eigene Angabe)',
    byOperator: 'dir, im Namen des Kunden',
    series: {
      title: (reference) => `Serie ${reference}`,
      intro: (total) =>
        `Zusammen gebucht und verrechnet: eine Rechnung über ${total}. Zahlung und Rechnung gelten für die ganze Serie.`,
      thisOne: 'dieser Termin',
      makeUpAppointment: 'Ersatztermin',
      toMakeUp: (count) =>
        count === 1 ? '1 Termin ist noch nachzuholen.' : `${count} Termine sind noch nachzuholen.`,
      bookMakeUp: 'Ersatztermin buchen',
      forfeited: 'Zu spät abgesagt: Der Termin verfällt.',
      willMakeUp: 'Abgesagt: Der Termin ist nachzuholen, es wird nichts zurückerstattet.',
      cancelHint:
        'Dieser Termin gehört zu einer Serie: Es wird nichts zurückerstattet. Nach deiner Absage ist er nachzuholen; die neue Zeit buchst du danach. Bitte storniere die Studiobuchung selbst.',
    },
    bookStudio: 'Studio buchen',
    confirmHint:
      'Hast du das Studio gebucht? Mit dem Bestätigen erhält der Kunde die Zusage mit Adresse.',
    confirm: 'Bestätigen',
    declineLabel: 'Nachricht an den Kunden (optional, steht in der Absage)',
    decline: 'Ablehnen',
    markPaid: 'Als bezahlt markieren',
    proposeLink: 'Stattdessen andere Zeiten vorschlagen',
    proposeAgain: 'Vorschläge durch andere Zeiten ersetzen',
    withdrawProposals: 'Vorschläge zurückziehen und ablehnen',
    proposeTitle: 'Andere Zeiten vorschlagen',
    proposeHint:
      'Wähle eine bis drei Zeiten, die jetzt frei sind. Der Kunde erhält sie per E-Mail und wählt eine aus; die angefragte Zeit ist damit vom Tisch.',
    proposeMessage: 'Nachricht an den Kunden (optional)',
    propose: 'Vorschläge senden',
    noTimes: 'In dieser Woche sind keine Zeiten frei.',
    earlier: '← Früher',
    later: 'Später →',
    backToRequest: 'Zurück zur Anfrage',
    cancelHint:
      'Diesen Termin stornieren? Der Kunde wird per E-Mail informiert und schuldet nichts. Bitte storniere die Studiobuchung selbst.',
    cancelMessage: 'Nachricht an den Kunden (optional, z. B. ein Ersatztermin)',
    cancel: 'Termin stornieren',
    cancelledBy: { customer: 'dem Kunden', operator: 'dir' },
    feeDue: 'Zu spät storniert: Der volle Betrag bleibt geschuldet.',
    refundDue: 'Bereits bezahlt: Bitte den Betrag zurückerstatten.',
    invalidTitle: 'Link ungültig',
    invalidText: 'Dieser Link ist ungültig oder abgelaufen.',
    tooLarge: 'Zu gross',
  },
}

function managePage(
  context: MailContext,
  now: number,
  focus: string | undefined,
  notice: Page | '',
  /** From the payment method: what helps to match the payment, e.g. a reference. */
  paymentDetails: [label: string, value: string][],
): Page {
  const { request, location, offer, studio } = context
  const locale = context.config.operatorLocale
  const t = TEXTS[locale]
  const room = studio?.rooms.find((r) => r.id === request.roomId)
  const open = request.status === 'requested'
  const overdue =
    open && ((request.expiresAt !== null && request.expiresAt <= now) || request.startsAt <= now)
  // Proposals wait for the customer: they can still be replaced or withdrawn.
  const proposed =
    request.status === 'alternative_proposed' &&
    (request.expiresAt === null || request.expiresAt > now)
  const owed =
    request.status === 'confirmed' || (request.status === 'cancelled' && request.cancellationFee)
  const paymentState = context.paymentState
  // A series is owed as a whole and never refunded; a cancelled appointment is made up for.
  const series = context.series
  const awaitingPayment = (owed || series !== null) && paymentState === 'open'
  const cancellable = request.status === 'confirmed' && request.startsAt > now
  const refundDue =
    series === null &&
    request.status === 'cancelled' &&
    !request.cancellationFee &&
    paymentState === 'paid'
  const toMakeUp = series ? appointmentsToMakeUp(series) : 0
  const seriesSection = series
    ? html`<h2>
          ${t.series.title(
            series.find((r) => r.id === request.seriesId)?.reference ?? request.reference,
          )}
        </h2>
        <p>
          ${t.series.intro(
            formatMoney(
              series
                .filter((r) => !r.seriesReplacement)
                .reduce((sum, r) => sum + r.amountRappen, 0),
              request.currency,
            ),
          )}
        </p>
        <ul>
          ${series.map((member) => {
            const zone =
              context.config.locations.find((l) => l.id === member.locationId)?.timezone ??
              location.timezone
            const when = formatAppointment(member.startsAt, member.endsAt, zone, locale)
            const url = context.seriesManageUrls[member.id] ?? ''
            const tags = [
              t.status[member.status],
              ...(member.seriesReplacement ? [t.series.makeUpAppointment] : []),
            ].join(', ')
            return member.id === request.id
              ? html`<li><strong>${when}</strong> – ${tags} (${t.series.thisOne})</li>`
              : html`<li><a href="${url.slice(url.indexOf('/a/'))}">${when}</a> – ${tags}</li>`
          })}
        </ul>
        ${
          toMakeUp > 0 && request.seriesId
            ? html`<p class="notice">
                ${t.series.toMakeUp(toMakeUp)}
                <a href="${makeUpPath(request.seriesId)}">${t.series.bookMakeUp}</a>
              </p>`
            : ''
        }`
    : ''
  const base = context.manageUrl.slice(context.manageUrl.indexOf('/a/'))
  const cancelForm = html`<form method="post">
    <input type="hidden" name="action" value="cancel" />
    <p>${series ? t.series.cancelHint : t.cancelHint}</p>
    <label for="cancel-message">${t.cancelMessage}</label>
    <textarea id="cancel-message" name="message" rows="3" maxlength="1000"></textarea>
    <button type="submit" class="secondary">${t.cancel}</button>
  </form>`

  const confirmForm = html`<form method="post">
    <input type="hidden" name="action" value="confirm" />
    <p>${t.confirmHint}</p>
    <button type="submit">${t.confirm}</button>
  </form>`
  const declineForm = html`<form method="post">
    <input type="hidden" name="action" value="decline" />
    <label for="message">${t.declineLabel}</label>
    <textarea id="message" name="message" rows="3" maxlength="1000"></textarea>
    <button type="submit" class="secondary">${t.decline}</button>
  </form>`

  return layout(
    locale,
    t.title(request.reference),
    html`<h1>${t.title(request.reference)}</h1>
      ${notice}
      <dl>
        ${row(t.labels.status, t.status[request.status])}
        ${row(
          t.labels.offer,
          `${localized(offer.name, offer.nameI18n, locale)} (${request.durationMinutes} ${t.minutes})`,
        )}
        ${row(
          t.labels.date,
          formatAppointment(request.startsAt, request.endsAt, location.timezone, locale),
        )}
        ${row(t.labels.location, location.name)}
        ${row(t.labels.studio, studio ? `${studio.name}${room ? `, ${room.name}` : ''}` : null)}
        ${row(t.labels.price, formatMoney(request.amountRappen, request.currency))}
        ${row(t.labels.payment, paymentState === 'none' ? null : t.payment[paymentState])}
        ${paymentDetails.map(([label, value]) => row(label, value))}
        ${row(t.labels.cancelledBy, request.cancelledBy ? t.cancelledBy[request.cancelledBy] : null)}
        ${row(t.labels.name, request.customerName)} ${row(t.labels.email, request.customerEmail)}
        ${row(t.labels.phone, request.customerPhone)} ${row(t.labels.message, request.message)}
        ${row(t.labels.language, t.languages[request.locale])}
        ${row(
          t.labels.sentBy,
          request.submittedBy === 'assistant'
            ? t.assistant
            : request.submittedBy === 'operator'
              ? t.byOperator
              : null,
        )}
        ${row(
          t.labels.answerBy,
          open && request.expiresAt !== null
            ? formatDeadline(request.expiresAt, location.timezone, locale)
            : null,
        )}
      </dl>
      ${
        studio?.bookingPortalUrl && open
          ? html`<p>
              <a href="${studio.bookingPortalUrl}" rel="noreferrer noopener" target="_blank"
                >${t.bookStudio}</a
              >
            </p>`
          : ''
      }
      ${
        context.proposals.length > 0
          ? html`<h2>${t.labels.proposals}</h2>
              <ul>
                ${context.proposals.map(
                  ({ proposal, location: at }) =>
                    html`<li>
                      ${formatAppointment(proposal.startsAt, proposal.endsAt, at.timezone, locale)},
                      ${at.name}
                    </li>`,
                )}
              </ul>`
          : ''
      }
      ${
        request.status !== 'cancelled'
          ? ''
          : series
            ? html`<p class="notice">
                ${request.cancellationFee ? t.series.forfeited : t.series.willMakeUp}
              </p>`
            : request.cancellationFee
              ? html`<p class="notice">${t.feeDue}</p>`
              : ''
      }
      ${seriesSection} ${refundDue ? html`<p class="notice error">${t.refundDue}</p>` : ''}
      ${overdue ? html`<p class="notice error">${t.failed.expired}</p>` : ''}
      ${
        open && !overdue
          ? focus === 'decline'
            ? html`${declineForm}${confirmForm}`
            : html`${confirmForm}${declineForm}`
          : ''
      }
      ${open && !overdue ? html`<p><a href="${base}/alternatives">${t.proposeLink}</a></p>` : ''}
      ${
        proposed
          ? html`<p><a href="${base}/alternatives">${t.proposeAgain}</a></p>
              <form method="post">
                <input type="hidden" name="action" value="decline" />
                <label for="message">${t.declineLabel}</label>
                <textarea id="message" name="message" rows="3" maxlength="1000"></textarea>
                <button type="submit" class="secondary">${t.withdrawProposals}</button>
              </form>`
          : ''
      }
      ${cancellable ? cancelForm : ''}
      ${
        awaitingPayment
          ? html`<form method="post">
              <input type="hidden" name="action" value="paid" />
              <button type="submit">${t.markPaid}</button>
            </form>`
          : ''
      }`,
  )
}

/** `YYYY-MM-DD` of an instant in the given time zone. */
function dayOf(instant: EpochMs, timezone: string): string {
  const p = toZonedParts(instant, timezone)
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

const invalidLink = (locale: Locale) =>
  layout(
    locale,
    TEXTS[locale].invalidTitle,
    html`<h1>${TEXTS[locale].invalidTitle}</h1>
      <p>${TEXTS[locale].invalidText}</p>`,
  )

/**
 * Pages behind the operator's links (Pflichtenheft A2): confirm, decline, mark as paid – without
 * a login. Opening a link only shows the request; nothing changes until a button is pressed, so
 * that link scanners and previews cannot trigger an action.
 */
export function actionsRoute(options: ActionsRouteOptions) {
  const load = async (c: Context) => {
    const config = await options.repository.loadTenantConfig(options.tenantSlug)
    const locale = config?.operatorLocale ?? DEFAULT_LOCALE
    const requestId = verifyManageToken(
      c.req.param('token') ?? '',
      options.now(),
      options.linkSecret,
    )
    const context = config && requestId ? await mailContext(options, config, requestId) : null
    return { context, locale }
  }

  /** Free times of one week for the offer of the request, at every active location. */
  const weekOfSlots = async (context: MailContext, from: string | undefined) => {
    const timezone = context.config.timezone
    const start = (() => {
      try {
        if (from) return parseBound(from, timezone, 'from')
      } catch {
        // An unreadable date falls back to the requested day.
      }
      return parseBound(dayOf(context.request.startsAt, timezone), timezone, 'from')
    })()
    const { slots, locations } = await searchSlots(
      options,
      { tenantSlug: options.tenantSlug, offer: context.offer.slug },
      () => ({ start, end: start + 7 * DAY }),
    )
    return { start, slots, locations, timezone }
  }

  return new Hono()
    .get('/:token/alternatives', async (c) => {
      const { context, locale } = await load(c)
      if (!context) return respond(c, invalidLink(locale), 404)
      const t = TEXTS[locale]
      const { request } = context
      const base = new URL(c.req.url).pathname.replace(/\/alternatives$/, '')
      const inTime = request.expiresAt === null || request.expiresAt > options.now()
      const answerable =
        (request.status === 'requested' && inTime && request.startsAt > options.now()) ||
        (request.status === 'alternative_proposed' && inTime)
      if (!answerable) return c.redirect(`${base}?failed=not_open`, 303)

      let week: Awaited<ReturnType<typeof weekOfSlots>>
      try {
        week = await weekOfSlots(context, c.req.query('from'))
      } catch {
        // The offer cannot be requested any more: nothing to propose.
        return c.redirect(`${base}?failed=not_open`, 303)
      }
      const byDay = new Map<string, typeof week.slots>()
      for (const slot of week.slots) {
        const zone = week.locations.find((l) => l.id === slot.locationId)?.timezone ?? week.timezone
        const day = formatDate(slot.start, zone, locale)
        byDay.set(day, [...(byDay.get(day) ?? []), slot])
      }
      const shift = (days: number) => dayOf(week.start + days * DAY + 12 * HOUR, week.timezone)
      return respond(
        c,
        layout(
          locale,
          t.proposeTitle,
          html`<h1>${t.proposeTitle}</h1>
            <p class="muted">
              ${t.title(request.reference)}:
              ${formatAppointment(
                request.startsAt,
                request.endsAt,
                context.location.timezone,
                locale,
              )},
              ${context.location.name}
            </p>
            <p>${t.proposeHint}</p>
            <nav>
              <a href="${base}/alternatives?from=${shift(-7)}">${t.earlier}</a>
              <a href="${base}/alternatives?from=${shift(7)}">${t.later}</a>
            </nav>
            <form method="post">
              ${byDay.size === 0 ? html`<p>${t.noTimes}</p>` : ''}
              ${[...byDay].map(
                ([day, slots]) =>
                  html`<h3>${day}</h3>
                    ${week.locations
                      .filter((l) => slots.some((s) => s.locationId === l.id))
                      .map(
                        (l) =>
                          html`<p>
                            <span class="muted">${l.name}</span><br />
                            ${slots
                              .filter((s) => s.locationId === l.id)
                              .map(
                                (s) =>
                                  html`<label class="check"
                                    ><input
                                      type="checkbox"
                                      name="slot"
                                      value="${l.slug}|${new Date(s.start).toISOString()}"
                                    />
                                    ${formatTime(s.start, l.timezone)}</label
                                  > `,
                              )}
                          </p>`,
                      )}`,
              )}
              <label for="message">${t.proposeMessage}</label>
              <textarea id="message" name="message" rows="3" maxlength="1000"></textarea>
              <button type="submit">${t.propose}</button>
            </form>
            <p><a href="${base}">${t.backToRequest}</a></p>`,
        ),
      )
    })
    .post(
      '/:token/alternatives',
      bodyLimit({
        maxSize: 16 * 1024,
        onError: (c) => c.text(TEXTS[DEFAULT_LOCALE].tooLarge, 413),
      }),
      async (c) => {
        const { context, locale } = await load(c)
        if (!context) return respond(c, invalidLink(locale), 404)
        const base = new URL(c.req.url).pathname.replace(/\/alternatives$/, '')
        const form = await c.req.parseBody({ all: true })
        const chosen = [form.slot ?? []].flat().filter((v): v is string => typeof v === 'string')
        const choices = chosen.map((value) => {
          const [location = '', start = ''] = value.split('|')
          return { location, start: Date.parse(start) }
        })
        if (choices.some((choice) => Number.isNaN(choice.start))) {
          return c.redirect(`${base}?failed=invalid_alternatives`, 303)
        }
        const message = typeof form.message === 'string' ? form.message.trim() : ''
        try {
          await proposeAlternatives(options, {
            tenantSlug: options.tenantSlug,
            requestId: context.request.id,
            choices,
            ...(message ? { message: message.slice(0, 1000) } : {}),
          })
        } catch (error) {
          if (error instanceof RequestError || error instanceof SlotsQueryError) {
            return c.redirect(`${base}?failed=${error.code}`, 303)
          }
          throw error
        }
        options.onMailQueued?.()
        return c.redirect(`${base}?done=proposed`, 303)
      },
    )
    .get('/:token', async (c) => {
      const { context, locale } = await load(c)
      if (!context) return respond(c, invalidLink(locale), 404)
      const t = TEXTS[locale]
      const done = t.done[(c.req.query('done') ?? '') as keyof PageTexts['done']]
      const failedCode = c.req.query('failed')
      const failed = failedCode
        ? (t.failed[failedCode as RequestErrorCode] ?? t.failed.not_open)
        : undefined
      const notice = done
        ? html`<p class="notice">${done}</p>`
        : failed
          ? html`<p class="notice error">${failed}</p>`
          : ''
      // What helps to match the payment (e.g. a reference) comes from the payment part.
      const paymentDetails = await options.payment.operatorDetails(
        paymentOf(context, options.now()),
        context.config.operatorLocale,
      )
      return respond(
        c,
        managePage(context, options.now(), c.req.query('do'), notice, paymentDetails),
      )
    })
    .post(
      '/:token',
      bodyLimit({ maxSize: 8 * 1024, onError: (c) => c.text(TEXTS[DEFAULT_LOCALE].tooLarge, 413) }),
      async (c) => {
        const { context, locale } = await load(c)
        if (!context) return respond(c, invalidLink(locale), 404)
        const form = await c.req.parseBody()
        const input = { tenantSlug: options.tenantSlug, requestId: context.request.id }
        // Redirect after the action, so that reloading the page does not repeat it.
        const back = (query: string) => c.redirect(`${new URL(c.req.url).pathname}?${query}`, 303)
        try {
          if (form.action === 'confirm') {
            await confirmRequest(options, input)
            options.onMailQueued?.()
            return back('done=confirmed')
          }
          if (form.action === 'decline') {
            const message = typeof form.message === 'string' ? form.message.trim() : ''
            await declineRequest(options, {
              ...input,
              ...(message ? { reason: message.slice(0, 1000) } : {}),
            })
            options.onMailQueued?.()
            return back('done=declined')
          }
          if (form.action === 'paid') {
            await markRequestPaid(options, input)
            return back('done=paid')
          }
          if (form.action === 'cancel') {
            const message = typeof form.message === 'string' ? form.message.trim() : ''
            await cancelRequest(options, {
              ...input,
              by: 'operator',
              ...(message ? { message: message.slice(0, 1000) } : {}),
            })
            options.onMailQueued?.()
            return back('done=cancelled')
          }
        } catch (error) {
          if (error instanceof RequestError) return back(`failed=${error.code}`)
          throw error
        }
        return back('failed=not_open')
      },
    )
}
