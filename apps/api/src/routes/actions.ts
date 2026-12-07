import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { html } from 'hono/html'
import type { HtmlEscapedString } from 'hono/utils/html'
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

const STATUS_LABEL: Record<RequestStatus, string> = {
  requested: 'Offen – wartet auf deine Antwort',
  confirmed: 'Bestätigt',
  declined: 'Abgelehnt',
  alternative_proposed: 'Alternative vorgeschlagen',
  expired: 'Abgelaufen',
  cancelled: 'Storniert',
}

const DONE: Record<string, string> = {
  confirmed: 'Die Anfrage ist bestätigt. Die Zusage geht per E-Mail an den Kunden.',
  declined: 'Die Anfrage ist abgelehnt. Die Absage geht per E-Mail an den Kunden.',
  paid: 'Der Termin ist als bezahlt markiert.',
}

const FAILED: Record<RequestErrorCode, string> = {
  conflict:
    'Nicht bestätigt: Ein anderer bestätigter Termin überschneidet sich oder lässt zu wenig Reisezeit.',
  expired: 'Nicht möglich: Die Antwortfrist oder der Termin ist bereits vorbei.',
  not_open: 'Nicht möglich: Die Anfrage wurde bereits bearbeitet.',
  not_found: 'Diese Anfrage gibt es nicht (mehr).',
  slot_unavailable: 'Diese Zeit ist nicht mehr verfügbar.',
}

function layout(title: string, body: Page): Page {
  return html`<!doctype html>
    <html lang="de">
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
  const room = studio?.rooms.find((r) => r.id === request.roomId)
  const open = request.status === 'requested'
  const overdue =
    open && ((request.expiresAt !== null && request.expiresAt <= now) || request.startsAt <= now)
  const awaitingPayment = request.status === 'confirmed' && request.paymentStatus === 'open'
  const payment =
    request.paymentStatus === 'paid'
      ? 'bezahlt'
      : request.paymentStatus === 'open'
        ? 'offen'
        : 'über das Studio'

  const confirmForm = html`<form method="post">
    <input type="hidden" name="action" value="confirm" />
    <p>Hast du das Studio gebucht? Mit dem Bestätigen erhält der Kunde die Zusage mit Adresse.</p>
    <button type="submit">Bestätigen</button>
  </form>`
  const declineForm = html`<form method="post">
    <input type="hidden" name="action" value="decline" />
    <label for="message">Nachricht an den Kunden (optional, steht in der Absage)</label>
    <textarea id="message" name="message" rows="3" maxlength="1000"></textarea>
    <button type="submit" class="secondary">Ablehnen</button>
  </form>`

  return layout(
    `Anfrage ${request.reference}`,
    html`<h1>Anfrage ${request.reference}</h1>
      ${notice}
      <dl>
        ${row('Status', STATUS_LABEL[request.status])}
        ${row('Angebot', `${offer.name} (${request.durationMinutes} Min.)`)}
        ${row('Termin', formatAppointment(request.startsAt, request.endsAt, location.timezone))}
        ${row('Standort', location.name)}
        ${row('Studio', studio ? `${studio.name}${room ? `, ${room.name}` : ''}` : null)}
        ${row('Preis', formatMoney(request.amountRappen, request.currency))}
        ${row('Zahlung', request.status === 'confirmed' ? payment : null)}
        ${row('Name', request.customerName)} ${row('E-Mail', request.customerEmail)}
        ${row('Telefon', request.customerPhone)} ${row('Nachricht', request.message)}
        ${row(
          'Antwortfrist',
          open && request.expiresAt !== null
            ? formatDeadline(request.expiresAt, location.timezone)
            : null,
        )}
      </dl>
      ${
        studio?.bookingPortalUrl && open
          ? html`<p>
              <a href="${studio.bookingPortalUrl}" rel="noreferrer noopener" target="_blank"
                >Studio buchen</a
              >
            </p>`
          : ''
      }
      ${overdue ? html`<p class="notice error">${FAILED.expired}</p>` : ''}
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
              <button type="submit">Als bezahlt markieren</button>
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

const invalidLink = () =>
  layout(
    'Link ungültig',
    html`<h1>Link ungültig</h1>
      <p>Dieser Link ist ungültig oder abgelaufen.</p>`,
  )

/**
 * Pages behind the operator's links (Pflichtenheft A2): confirm, decline, mark as paid – without
 * a login. Opening a link only shows the request; nothing changes until a button is pressed, so
 * that link scanners and previews cannot trigger an action.
 */
export function actionsRoute(options: ActionsRouteOptions) {
  const load = async (c: Context) => {
    const requestId = verifyManageToken(
      c.req.param('token') ?? '',
      options.now(),
      options.linkSecret,
    )
    if (!requestId) return null
    const config = await options.repository.loadTenantConfig(options.tenantSlug)
    return config ? mailContext(options, config, requestId) : null
  }

  return new Hono()
    .get('/:token', async (c) => {
      const context = await load(c)
      if (!context) return respond(c, invalidLink(), 404)
      const done = DONE[c.req.query('done') ?? '']
      const failed = FAILED[(c.req.query('failed') ?? '') as RequestErrorCode]
      const notice = done
        ? html`<p class="notice">${done}</p>`
        : failed
          ? html`<p class="notice error">${failed}</p>`
          : ''
      return respond(c, managePage(context, options.now(), c.req.query('do'), notice))
    })
    .post(
      '/:token',
      bodyLimit({ maxSize: 8 * 1024, onError: (c) => c.text('Zu gross', 413) }),
      async (c) => {
        const context = await load(c)
        if (!context) return respond(c, invalidLink(), 404)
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
