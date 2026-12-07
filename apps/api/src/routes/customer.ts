import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { html } from 'hono/html'
import { DEFAULT_LOCALE, localized } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import { verifyCustomerToken } from '../links/tokens'
import { mailContext } from '../mail/delivery'
import { formatAppointment, formatDeadline, formatMoney } from '../mail/format'
import type { MailContext, MailSettings } from '../mail/templates'
import type { RequestStatus } from '../requests/repository'
import { BILLING_COUNTRIES } from '../payment/payments'
import type { BillingAddress } from '../payment/method'
import {
  RequestError,
  acceptAlternative,
  cancelRequest,
  cancellationTerms,
  invoiceAvailable,
  requestInvoice,
} from '../requests/service'
import type { RequestErrorCode, RequestsServiceDeps } from '../requests/service'
import { layout, respond, row } from './pages'
import type { Page } from './pages'

export interface CustomerRouteOptions extends RequestsServiceDeps {
  tenantSlug: string
  mail: MailSettings
  linkSecret: string
  /** Called after a change that queued e-mails, so that they go out right away. */
  onMailQueued?: () => void
}

/** Wording of the customer's page, in the language the customer used in the form. */
interface PageTexts {
  title: (reference: string) => string
  status: Record<RequestStatus, string>
  labels: Record<'status' | 'offer' | 'date' | 'place' | 'price' | 'answerBy', string>
  minutes: string
  done: Record<'accepted' | 'cancelled' | 'withdrawn' | 'invoice', string>
  failed: Record<'slot_unavailable' | 'expired' | 'not_open' | 'invalid_address' | 'other', string>
  invoiceTitle: string
  invoiceHint: string
  invoiceFields: Record<'street' | 'postalCode' | 'city' | 'country', string>
  countries: Record<(typeof BILLING_COUNTRIES)[number], string>
  invoiceSend: string
  proposalsTitle: string
  proposalsHint: (deadline: string | null) => string
  choose: string
  noneFits: string
  withdrawHint: string
  withdraw: string
  cancelTitle: string
  cancelFree: (until: string) => string
  cancelLate: (hours: number, amount: string) => string
  cancelMessage: string
  cancel: string
  feeDue: (amount: string) => string
  invalidTitle: string
  invalidText: string
}

const TEXTS: Record<Locale, PageTexts> = {
  en: {
    title: (reference) => `Your request ${reference}`,
    status: {
      requested: 'Received – waiting for confirmation',
      confirmed: 'Confirmed',
      declined: 'Declined',
      alternative_proposed: 'Other times proposed – please choose',
      expired: 'Expired',
      cancelled: 'Cancelled',
    },
    labels: {
      status: 'Status',
      offer: 'Offer',
      date: 'Date',
      place: 'Location',
      price: 'Price',
      answerBy: 'Answer by',
    },
    minutes: 'min',
    done: {
      accepted:
        'Thank you. Your choice has been received; you will get the confirmation by e-mail as soon as the room is booked.',
      cancelled: 'The appointment is cancelled. You will receive a confirmation by e-mail.',
      withdrawn: 'The request has been withdrawn.',
      invoice: 'The invoice is on its way to your e-mail address.',
    },
    failed: {
      slot_unavailable:
        'Unfortunately this time has just been taken. Please choose another one or make a new request.',
      expired: 'This is no longer possible: the deadline or the appointment has passed.',
      not_open: 'This is no longer possible: the request has been processed in the meantime.',
      invalid_address: 'Please fill in street, postal code and town.',
      other: 'That did not work. Please try again.',
    },
    proposalsTitle: 'Proposed times',
    proposalsHint: (deadline) =>
      deadline
        ? `The time you requested is not possible. Please choose one of these by ${deadline}.`
        : 'The time you requested is not possible. Please choose one of these.',
    choose: 'Choose this time',
    noneFits: 'None of these suits me',
    withdrawHint: 'No longer need the appointment?',
    withdraw: 'Withdraw request',
    cancelTitle: 'Cancel the appointment',
    cancelFree: (until) => `You can cancel free of charge until ${until}.`,
    cancelLate: (hours, amount) =>
      `The appointment is less than ${hours} hours away: if you cancel now, the full amount of ${amount} remains due.`,
    cancelMessage: 'Message (optional)',
    cancel: 'Cancel appointment',
    feeDue: (amount) => `Cancelled too late: the full amount of ${amount} remains due.`,
    invoiceTitle: 'Invoice with your address',
    invoiceHint:
      'Do you need an invoice that shows your address, for example for your health insurance? Enter it here and you will receive the invoice again by e-mail.',
    invoiceFields: {
      street: 'Street and number',
      postalCode: 'Postal code',
      city: 'Town',
      country: 'Country',
    },
    countries: {
      CH: 'Switzerland',
      LI: 'Liechtenstein',
      DE: 'Germany',
      AT: 'Austria',
      FR: 'France',
      IT: 'Italy',
    },
    invoiceSend: 'Send invoice',
    invalidTitle: 'Invalid link',
    invalidText: 'This link is invalid or has expired.',
  },
  de: {
    title: (reference) => `Deine Anfrage ${reference}`,
    status: {
      requested: 'Eingegangen – wartet auf Bestätigung',
      confirmed: 'Bestätigt',
      declined: 'Abgelehnt',
      alternative_proposed: 'Andere Zeiten vorgeschlagen – bitte wählen',
      expired: 'Verfallen',
      cancelled: 'Storniert',
    },
    labels: {
      status: 'Status',
      offer: 'Angebot',
      date: 'Termin',
      place: 'Ort',
      price: 'Preis',
      answerBy: 'Antwort bis',
    },
    minutes: 'Min.',
    done: {
      accepted:
        'Danke. Deine Wahl ist eingegangen; die Bestätigung erhältst du per E-Mail, sobald der Raum gebucht ist.',
      cancelled: 'Der Termin ist storniert. Du erhältst eine Bestätigung per E-Mail.',
      withdrawn: 'Die Anfrage ist zurückgezogen.',
      invoice: 'Die Rechnung ist unterwegs an deine E-Mail-Adresse.',
    },
    failed: {
      slot_unavailable:
        'Diese Zeit wurde leider gerade vergeben. Bitte wähle eine andere oder stelle eine neue Anfrage.',
      expired: 'Das ist nicht mehr möglich: Die Frist oder der Termin ist vorbei.',
      not_open: 'Das ist nicht mehr möglich: Die Anfrage wurde inzwischen bearbeitet.',
      invalid_address: 'Bitte fülle Strasse, PLZ und Ort aus.',
      other: 'Das hat nicht geklappt. Bitte versuche es nochmals.',
    },
    proposalsTitle: 'Vorgeschlagene Zeiten',
    proposalsHint: (deadline) =>
      deadline
        ? `Die gewünschte Zeit ist nicht möglich. Bitte wähle bis ${deadline} eine dieser Zeiten.`
        : 'Die gewünschte Zeit ist nicht möglich. Bitte wähle eine dieser Zeiten.',
    choose: 'Diese Zeit wählen',
    noneFits: 'Keine davon passt mir',
    withdrawHint: 'Brauchst du den Termin nicht mehr?',
    withdraw: 'Anfrage zurückziehen',
    cancelTitle: 'Termin absagen',
    cancelFree: (until) => `Bis ${until} kannst du kostenlos absagen.`,
    cancelLate: (hours, amount) =>
      `Der Termin ist in weniger als ${hours} Stunden: Sagst du jetzt ab, bleibt der volle Betrag von ${amount} geschuldet.`,
    cancelMessage: 'Nachricht (optional)',
    cancel: 'Termin absagen',
    feeDue: (amount) => `Zu spät abgesagt: Der volle Betrag von ${amount} bleibt geschuldet.`,
    invoiceTitle: 'Rechnung mit deiner Adresse',
    invoiceHint:
      'Brauchst du eine Rechnung mit deiner Adresse, zum Beispiel für die Krankenkasse? Trag sie hier ein, dann erhältst du die Rechnung nochmals per E-Mail.',
    invoiceFields: {
      street: 'Strasse und Nummer',
      postalCode: 'PLZ',
      city: 'Ort',
      country: 'Land',
    },
    countries: {
      CH: 'Schweiz',
      LI: 'Liechtenstein',
      DE: 'Deutschland',
      AT: 'Österreich',
      FR: 'Frankreich',
      IT: 'Italien',
    },
    invoiceSend: 'Rechnung senden',
    invalidTitle: 'Link ungültig',
    invalidText: 'Dieser Link ist ungültig oder abgelaufen.',
  },
}

function customerPage(
  context: MailContext,
  now: number,
  notice: Page | '',
  /** From the payment part: whether an invoice with address is possible, and the stored address. */
  invoice: { possible: boolean; address: BillingAddress | null },
): Page {
  const { request, location, offer, studio, config } = context
  const locale = request.locale
  const t = TEXTS[locale]
  const amount = formatMoney(request.amountRappen, request.currency)
  const terms = cancellationTerms(request, config, now)
  const area = (at: MailContext['location'], room: MailContext['studio']) =>
    room?.areaDescription
      ? `${at.name} (${localized(room.areaDescription, room.areaDescriptionI18n, locale)})`
      : at.name
  // The exact address is only shown once the appointment is confirmed (K8).
  const place =
    request.status === 'confirmed' && studio
      ? `${studio.name}${studio.address ? `, ${studio.address}` : ''}`
      : area(location, studio)
  const deadline =
    request.expiresAt !== null ? formatDeadline(request.expiresAt, location.timezone, locale) : null
  const overdue = request.expiresAt !== null && request.expiresAt <= now
  const billing = invoice.address

  const messageField = html`<label for="message">${t.cancelMessage}</label>
    <textarea id="message" name="message" rows="2" maxlength="1000"></textarea>`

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
        ${row(t.labels.place, place)} ${row(t.labels.price, amount)}
        ${row(t.labels.answerBy, request.status === 'requested' && !overdue ? deadline : null)}
      </dl>
      ${
        request.status === 'cancelled' && request.cancellationFee
          ? html`<p class="notice">${t.feeDue(amount)}</p>`
          : ''
      }
      ${
        request.status === 'alternative_proposed' && !overdue
          ? html`<h2>${t.proposalsTitle}</h2>
              <p>${t.proposalsHint(deadline)}</p>
              ${context.proposals.map(
                ({ proposal, location: at, studio: room }) =>
                  html`<form method="post">
                    <input type="hidden" name="action" value="accept" />
                    <input type="hidden" name="proposal" value="${proposal.id}" />
                    <p>
                      <strong
                        >${formatAppointment(
                          proposal.startsAt,
                          proposal.endsAt,
                          at.timezone,
                          locale,
                        )}</strong
                      ><br />
                      ${area(at, room)}
                    </p>
                    <button type="submit">${t.choose}</button>
                  </form>`,
              )}
              <form method="post">
                <input type="hidden" name="action" value="cancel" />
                <button type="submit" class="secondary">${t.noneFits}</button>
              </form>`
          : ''
      }
      ${
        request.status === 'requested' && !overdue
          ? html`<form method="post">
              <input type="hidden" name="action" value="cancel" />
              <p>${t.withdrawHint}</p>
              <button type="submit" class="secondary">${t.withdraw}</button>
            </form>`
          : ''
      }
      ${
        request.status === 'confirmed' && terms.possible
          ? html`<h2>${t.cancelTitle}</h2>
              <form method="post">
                <input type="hidden" name="action" value="cancel" />
                <p class="${terms.free ? '' : 'notice error'}">
                  ${
                    terms.free
                      ? t.cancelFree(formatDeadline(terms.freeUntil, location.timezone, locale))
                      : t.cancelLate(config.freeCancellationHours, amount)
                  }
                </p>
                ${messageField}
                <button type="submit" class="secondary">${t.cancel}</button>
              </form>`
          : ''
      }
      ${
        invoice.possible
          ? html`<h2>${t.invoiceTitle}</h2>
              <form method="post">
                <input type="hidden" name="action" value="invoice" />
                <p>${t.invoiceHint}</p>
                <label for="street">${t.invoiceFields.street}</label>
                <input
                  type="text"
                  id="street"
                  name="street"
                  maxlength="70"
                  required
                  autocomplete="street-address"
                  value="${billing?.street ?? ''}"
                />
                <label for="postalCode">${t.invoiceFields.postalCode}</label>
                <input
                  type="text"
                  id="postalCode"
                  name="postalCode"
                  maxlength="16"
                  required
                  autocomplete="postal-code"
                  value="${billing?.postalCode ?? ''}"
                />
                <label for="city">${t.invoiceFields.city}</label>
                <input
                  type="text"
                  id="city"
                  name="city"
                  maxlength="35"
                  required
                  autocomplete="address-level2"
                  value="${billing?.city ?? ''}"
                />
                <label for="country">${t.invoiceFields.country}</label>
                <select id="country" name="country">
                  ${BILLING_COUNTRIES.map((code) =>
                    code === (billing?.country ?? 'CH')
                      ? html`<option value="${code}" selected>${t.countries[code]}</option>`
                      : html`<option value="${code}">${t.countries[code]}</option>`,
                  )}
                </select>
                <button type="submit">${t.invoiceSend}</button>
              </form>`
          : ''
      }`,
  )
}

const invalidLink = (locale: Locale) =>
  layout(
    locale,
    TEXTS[locale].invalidTitle,
    html`<h1>${TEXTS[locale].invalidTitle}</h1>
      <p>${TEXTS[locale].invalidText}</p>`,
  )

/**
 * The customer's own page behind the link in their e-mails: see the request, accept a proposed
 * time, withdraw the request or cancel the appointment – without an account. As with the
 * operator pages, opening the link never changes anything; only a button does.
 *
 * The page never shows the studio or its address before the appointment is confirmed (K8).
 */
export function customerRoute(options: CustomerRouteOptions) {
  const load = async (c: Context) => {
    const requestId = verifyCustomerToken(
      c.req.param('token') ?? '',
      options.now(),
      options.linkSecret,
    )
    const config = requestId ? await options.repository.loadTenantConfig(options.tenantSlug) : null
    return config && requestId ? mailContext(options, config, requestId) : null
  }

  return new Hono()
    .get('/:token', async (c) => {
      const context = await load(c)
      // The language of the customer is not known for an invalid link.
      if (!context) return respond(c, invalidLink(DEFAULT_LOCALE), 404)
      const t = TEXTS[context.request.locale]
      const done = t.done[(c.req.query('done') ?? '') as keyof PageTexts['done']]
      const failedCode = c.req.query('failed')
      const failed = failedCode
        ? (t.failed[failedCode as keyof PageTexts['failed']] ?? t.failed.other)
        : undefined
      const notice = done
        ? html`<p class="notice">${done}</p>`
        : failed
          ? html`<p class="notice error">${failed}</p>`
          : ''
      const { config, request, offer, location } = context
      const possible = await invoiceAvailable(options, request, config)
      const address = possible
        ? await options.payment.billingAddress({
            config,
            request,
            offer,
            location,
            now: options.now(),
          })
        : null
      return respond(c, customerPage(context, options.now(), notice, { possible, address }))
    })
    .post(
      '/:token',
      bodyLimit({ maxSize: 8 * 1024, onError: (c) => c.text('Too large', 413) }),
      async (c) => {
        const context = await load(c)
        if (!context) return respond(c, invalidLink(DEFAULT_LOCALE), 404)
        const form = await c.req.parseBody()
        const input = { tenantSlug: options.tenantSlug, requestId: context.request.id }
        // Redirect after the action, so that reloading the page does not repeat it.
        const back = (query: string) => c.redirect(`${new URL(c.req.url).pathname}?${query}`, 303)
        try {
          if (form.action === 'accept' && typeof form.proposal === 'string') {
            await acceptAlternative(options, { ...input, proposalId: form.proposal })
            options.onMailQueued?.()
            return back('done=accepted')
          }
          if (form.action === 'cancel') {
            const message = typeof form.message === 'string' ? form.message.trim() : ''
            const wasConfirmed = context.request.status === 'confirmed'
            await cancelRequest(options, {
              ...input,
              by: 'customer',
              ...(message ? { message: message.slice(0, 1000) } : {}),
            })
            options.onMailQueued?.()
            return back(wasConfirmed ? 'done=cancelled' : 'done=withdrawn')
          }
          if (form.action === 'invoice') {
            const field = (name: string) => {
              const value = form[name]
              return typeof value === 'string' ? value : ''
            }
            await requestInvoice(options, {
              ...input,
              address: {
                street: field('street'),
                postalCode: field('postalCode'),
                city: field('city'),
                country: field('country'),
              },
            })
            options.onMailQueued?.()
            return back('done=invoice')
          }
        } catch (error) {
          if (error instanceof RequestError) {
            const known: RequestErrorCode[] = [
              'slot_unavailable',
              'expired',
              'not_open',
              'invalid_address',
            ]
            return back(`failed=${known.includes(error.code) ? error.code : 'other'}`)
          }
          throw error
        }
        return back('failed=other')
      },
    )
}
