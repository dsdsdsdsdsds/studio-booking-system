import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { html } from 'hono/html'
import type { HtmlEscapedString } from 'hono/utils/html'
import { DEFAULT_LOCALE, localized } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import { verifyManageToken } from '../links/tokens'
import { mailContext } from '../mail/delivery'
import { formatAppointment, formatDeadline, formatMoney } from '../mail/format'
import type { MailContext, MailSettings } from '../mail/templates'
import type { RequestStatus } from '../requests/repository'
import { RequestError, confirmRequest, declineRequest, markRequestPaid } from '../requests/service'
import type { RequestErrorCode, RequestsServiceDeps } from '../requests/service'

export interface ActionsRouteOptions extends RequestsServiceDeps {
  tenantSlug: string
  mail: MailSettings
  linkSecret: string
  /** Called after a change that queued e-mails, so that they go out right away. */
  onMailQueued?: () => void
}

type Page = HtmlEscapedString | Promise<HtmlEscapedString>

/** Wording of the operator pages per language (`settings.operator_locale`). */
interface PageTexts {
  title: (reference: string) => string
  status: Record<RequestStatus, string>
  done: Record<'confirmed' | 'declined' | 'paid', string>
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
    | 'answerBy',
    string
  >
  minutes: string
  payment: Record<'paid' | 'open' | 'not_applicable', string>
  languages: Record<Locale, string>
  assistant: string
  bookStudio: string
  confirmHint: string
  confirm: string
  declineLabel: string
  decline: string
  markPaid: string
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
    },
    failed: {
      conflict:
        'Not confirmed: another confirmed appointment overlaps or leaves too little travel time.',
      expired: 'Not possible: the answer deadline or the appointment has already passed.',
      not_open: 'Not possible: the request has already been processed.',
      not_found: 'This request does not exist (any more).',
      slot_unavailable: 'This time is no longer available.',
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
      answerBy: 'Answer by',
    },
    minutes: 'min',
    payment: { paid: 'paid', open: 'open', not_applicable: 'through the studio' },
    languages: { en: 'English', de: 'German' },
    assistant: 'an AI assistant on behalf of the customer (self-declared)',
    bookStudio: 'Book the studio',
    confirmHint:
      'Have you booked the studio? On confirming, the customer receives the confirmation with the address.',
    confirm: 'Confirm',
    declineLabel: 'Message to the customer (optional, included in the refusal)',
    decline: 'Decline',
    markPaid: 'Mark as paid',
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
    },
    failed: {
      conflict:
        'Nicht bestätigt: Ein anderer bestätigter Termin überschneidet sich oder lässt zu wenig Reisezeit.',
      expired: 'Nicht möglich: Die Antwortfrist oder der Termin ist bereits vorbei.',
      not_open: 'Nicht möglich: Die Anfrage wurde bereits bearbeitet.',
      not_found: 'Diese Anfrage gibt es nicht (mehr).',
      slot_unavailable: 'Diese Zeit ist nicht mehr verfügbar.',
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
      answerBy: 'Antwortfrist',
    },
    minutes: 'Min.',
    payment: { paid: 'bezahlt', open: 'offen', not_applicable: 'über das Studio' },
    languages: { en: 'Englisch', de: 'Deutsch' },
    assistant: 'einem KI-Assistenten im Auftrag des Kunden (eigene Angabe)',
    bookStudio: 'Studio buchen',
    confirmHint:
      'Hast du das Studio gebucht? Mit dem Bestätigen erhält der Kunde die Zusage mit Adresse.',
    confirm: 'Bestätigen',
    declineLabel: 'Nachricht an den Kunden (optional, steht in der Absage)',
    decline: 'Ablehnen',
    markPaid: 'Als bezahlt markieren',
    invalidTitle: 'Link ungültig',
    invalidText: 'Dieser Link ist ungültig oder abgelaufen.',
    tooLarge: 'Zu gross',
  },
}

function layout(locale: Locale, title: string, body: Page): Page {
  return html`<!doctype html>
    <html lang="${locale}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex, nofollow" />
        <title>${title}</title>
        <style>
          body {
            font:
              16px/1.5 system-ui,
              sans-serif;
            max-width: 34rem;
            margin: 0 auto;
            padding: 1rem;
            color: #1c1c1c;
            background: #fff;
          }
          h1 {
            font-size: 1.3rem;
          }
          dl {
            display: grid;
            grid-template-columns: 8rem 1fr;
            gap: 0.25rem 0.75rem;
          }
          dt {
            color: #555;
          }
          dd {
            margin: 0;
            overflow-wrap: anywhere;
          }
          .notice {
            padding: 0.75rem;
            border-radius: 6px;
            background: #e8f4ea;
          }
          .error {
            background: #fbe9e7;
          }
          form {
            margin: 1.25rem 0;
          }
          button {
            font: inherit;
            padding: 0.6rem 1rem;
            border-radius: 6px;
            border: 1px solid #1c1c1c;
            background: #1c1c1c;
            color: #fff;
            cursor: pointer;
          }
          button.secondary {
            background: #fff;
            color: #1c1c1c;
          }
          textarea {
            font: inherit;
            width: 100%;
            box-sizing: border-box;
            margin: 0.25rem 0 0.5rem;
          }
        </style>
      </head>
      <body>
        ${body}
      </body>
    </html>`
}

function row(label: string, value: string | null | undefined): Page | '' {
  return value
    ? html`<dt>${label}</dt>
        <dd>${value}</dd>`
    : ''
}

function managePage(
  context: MailContext,
  now: number,
  focus: string | undefined,
  notice: Page | '',
): Page {
  const { request, location, offer, studio } = context
  const locale = context.config.operatorLocale
  const t = TEXTS[locale]
  const room = studio?.rooms.find((r) => r.id === request.roomId)
  const open = request.status === 'requested'
  const overdue =
    open && ((request.expiresAt !== null && request.expiresAt <= now) || request.startsAt <= now)
  const awaitingPayment = request.status === 'confirmed' && request.paymentStatus === 'open'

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
        ${row(
          t.labels.payment,
          request.status === 'confirmed' ? t.payment[request.paymentStatus] : null,
        )}
        ${row(t.labels.name, request.customerName)} ${row(t.labels.email, request.customerEmail)}
        ${row(t.labels.phone, request.customerPhone)} ${row(t.labels.message, request.message)}
        ${row(t.labels.language, t.languages[request.locale])}
        ${row(t.labels.sentBy, request.submittedBy === 'assistant' ? t.assistant : null)}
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
      ${overdue ? html`<p class="notice error">${t.failed.expired}</p>` : ''}
      ${
        open && !overdue
          ? focus === 'decline'
            ? html`${declineForm}${confirmForm}`
            : html`${confirmForm}${declineForm}`
          : ''
      }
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

function respond(c: Context, page: Page, status: 200 | 404 = 200) {
  // The page shows customer data: never cache it, never leak the link as referrer.
  c.header('Cache-Control', 'no-store')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('X-Robots-Tag', 'noindex, nofollow')
  c.header(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
  )
  return c.html(page, status)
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

  return new Hono()
    .get('/:token', async (c) => {
      const { context, locale } = await load(c)
      if (!context) return respond(c, invalidLink(locale), 404)
      const t = TEXTS[locale]
      const done = t.done[(c.req.query('done') ?? '') as keyof PageTexts['done']]
      const failed = t.failed[(c.req.query('failed') ?? '') as RequestErrorCode]
      const notice = done
        ? html`<p class="notice">${done}</p>`
        : failed
          ? html`<p class="notice error">${failed}</p>`
          : ''
      return respond(c, managePage(context, options.now(), c.req.query('do'), notice))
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
        } catch (error) {
          if (error instanceof RequestError) return back(`failed=${error.code}`)
          throw error
        }
        return back('failed=not_open')
      },
    )
}
