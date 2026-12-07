import { DAY, HOUR, MINUTE } from '@studio-booking/core'
import type { EpochMs } from '@studio-booking/core'
import { signCustomerToken, signManageToken } from '../links/tokens'
import type { PaymentContext } from '../payment/method'
import type { MailKind, RequestRecord, RequestsRepository } from '../requests/repository'
import { loadSeries } from '../requests/series'
import type { SlotsRepository, TenantConfig } from '../slots/repository'
import type { Mailer } from './mailer'
import type { MailOutbox } from './outbox'
import type { Payments } from '../payment/payments'
import { renderMail } from './templates'
import type { MailContext, MailSettings } from './templates'

export interface MailDeps {
  repository: SlotsRepository
  requests: RequestsRepository
  outbox: MailOutbox
  mailer: Mailer
  now: () => EpochMs
  mail: MailSettings
  /** Secret for the operator's links. */
  linkSecret: string
  /** The payment part: what a confirmation says about paying, and invoices. */
  payment: Payments
  /** Called with the request number when payment details could not be produced. */
  onPaymentFailure?: (reference: string) => void
}

/** Waiting time after the 1st, 2nd, … failed attempt; after the last one the e-mail is given up. */
const RETRY_DELAYS = [MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR, 6 * HOUR, DAY]
const BATCH_SIZE = 20
/** The operator's link stays valid this long after the appointment (to mark it as paid). */
const MANAGE_LINK_VALIDITY_AFTER = 90 * DAY
/** The customer's link outlives the requested time, so that it still works for alternatives. */
const CUSTOMER_LINK_VALIDITY_AFTER = 60 * DAY

export function manageUrl(
  request: Pick<RequestRecord, 'id' | 'endsAt'>,
  deps: Pick<MailDeps, 'mail' | 'linkSecret'>,
): string {
  const token = signManageToken(
    request.id,
    request.endsAt + MANAGE_LINK_VALIDITY_AFTER,
    deps.linkSecret,
  )
  return `${deps.mail.publicApiUrl.replace(/\/+$/, '')}/a/${token}`
}

/** Link to the customer's own page: accept an alternative, cancel or withdraw the request. */
export function customerUrl(
  request: Pick<RequestRecord, 'id' | 'endsAt'>,
  deps: Pick<MailDeps, 'mail' | 'linkSecret'>,
): string {
  const token = signCustomerToken(
    request.id,
    request.endsAt + CUSTOMER_LINK_VALIDITY_AFTER,
    deps.linkSecret,
  )
  return `${deps.mail.publicApiUrl.replace(/\/+$/, '')}/r/${token}`
}

/** Everything a template may use, or `null` if the request or its configuration is gone. */
export async function mailContext(
  deps: Pick<MailDeps, 'requests' | 'mail' | 'linkSecret' | 'payment' | 'now'>,
  config: TenantConfig,
  requestId: string,
): Promise<MailContext | null> {
  const request = await deps.requests.findRequest(config.tenantId, requestId)
  if (!request) return null
  const location = config.locations.find((l) => l.id === request.locationId)
  const offer = config.offers.find((o) => o.id === request.offerId)
  if (!location || !offer) return null
  const lastChange = await deps.requests.lastStatusChange(config.tenantId, request.id)
  const series = await loadSeries(deps.requests, request)
  const proposals =
    request.status === 'alternative_proposed'
      ? await deps.requests.listProposals(config.tenantId, request.id)
      : []
  return {
    config,
    request,
    location,
    offer,
    studio: location.studios.find((s) => s.id === request.studioId) ?? null,
    series,
    seriesUrls: Object.fromEntries((series ?? []).map((r) => [r.id, customerUrl(r, deps)])),
    seriesManageUrls: Object.fromEntries((series ?? []).map((r) => [r.id, manageUrl(r, deps)])),
    note: lastChange?.note ?? null,
    previousStatus: lastChange?.fromStatus ?? null,
    proposals: proposals.flatMap((proposal) => {
      const place = config.locations.find((l) => l.id === proposal.locationId)
      return place
        ? [
            {
              proposal,
              location: place,
              studio: place.studios.find((s) => s.id === proposal.studioId) ?? null,
            },
          ]
        : []
    }),
    settings: deps.mail,
    manageUrl: manageUrl(request, deps),
    customerUrl: customerUrl(request, deps),
    paymentState: await deps.payment.state({
      config,
      request,
      offer,
      location,
      now: deps.now(),
      ...(series ? { series } : {}),
    }),
    payment: null,
    invoice: null,
  }
}

/** The request of a page or an e-mail as the payment part needs it. */
export function paymentOf(context: MailContext, now: EpochMs): PaymentContext {
  const { config, request, offer, location, series } = context
  return { config, request, offer, location, now, ...(series ? { series } : {}) }
}

/**
 * Asks the payment method for what an e-mail needs: the payment instructions of a confirmation,
 * or the invoice with the customer's address. If the method fails, the confirmation still goes
 * out (it then announces the payment details separately) and the failure is reported.
 */
async function withPayment(
  deps: MailDeps,
  context: MailContext,
  kind: MailKind,
): Promise<MailContext> {
  const { request } = context
  const payment = paymentOf(context, deps.now())
  try {
    // An appointment booked into an existing series is not billed again.
    const first = kind === 'request_confirmed_customer' && request.seriesId === null
    if (first || kind === 'series_confirmed_customer') {
      return { ...context, payment: await deps.payment.instructions(payment) }
    }
    if (kind === 'invoice_customer') {
      return { ...context, invoice: await deps.payment.invoice(payment) }
    }
  } catch {
    deps.onPaymentFailure?.(request.reference)
  }
  return context
}

/** Short technical reason; mail errors can quote addresses, so only codes are kept. */
function describeFailure(error: unknown): string {
  const e = error as { code?: unknown; responseCode?: unknown } | null
  const code = typeof e?.code === 'string' ? e.code : 'ERROR'
  return typeof e?.responseCode === 'number' ? `${code} ${e.responseCode}` : code
}

export interface DeliveryResult {
  sent: number
  /** Failed for now, will be tried again. */
  retrying: number
  /** Given up, or no recipient (any more). */
  dropped: number
  /** E-mails that could not be sent in any attempt and are not tried again. */
  givenUp: { requestId: string; kind: MailKind }[]
}

/**
 * Sends the e-mails that are due. An e-mail is rendered from the current data right before it
 * is sent. Failures are retried with growing pauses; delivery is at-least-once (a crash between
 * sending and recording can lead to a duplicate, never to a lost e-mail).
 */
export async function deliverMail(deps: MailDeps, tenantSlug: string): Promise<DeliveryResult> {
  const result: DeliveryResult = { sent: 0, retrying: 0, dropped: 0, givenUp: [] }
  const config = await deps.repository.loadTenantConfig(tenantSlug)
  if (!config) return result

  for (const mail of await deps.outbox.listDue(config.tenantId, deps.now(), BATCH_SIZE)) {
    const loaded = await mailContext(deps, config, mail.requestId)
    const context = loaded ? await withPayment(deps, loaded, mail.kind) : loaded
    const message = context ? renderMail(mail.kind, context) : null
    if (!message) {
      await deps.outbox.markFailed(config.tenantId, mail.id, 'NO_RECIPIENT', null)
      result.dropped++
      continue
    }
    try {
      await deps.mailer.send(message)
      await deps.outbox.markSent(config.tenantId, mail.id, deps.now())
      result.sent++
    } catch (error) {
      const delay = RETRY_DELAYS[mail.attempts]
      const retryAt = delay === undefined ? null : deps.now() + delay
      await deps.outbox.markFailed(config.tenantId, mail.id, describeFailure(error), retryAt)
      if (retryAt === null) {
        result.dropped++
        result.givenUp.push({ requestId: mail.requestId, kind: mail.kind })
      } else result.retrying++
    }
  }
  return result
}

/**
 * Runs `deliverMail` one at a time: a kick while a run is in progress leads to exactly one more
 * run afterwards, so that an e-mail is never sent twice by overlapping runs.
 */
export function createMailPump(
  deps: MailDeps,
  tenantSlug: string,
  report: (result: DeliveryResult | 'error') => void = () => undefined,
): { kick(): void; idle(): Promise<void> } {
  let running: Promise<void> | null = null
  let again = false
  const run = async (): Promise<void> => {
    do {
      again = false
      try {
        report(await deliverMail(deps, tenantSlug))
      } catch {
        report('error')
      }
    } while (again)
    running = null
  }
  return {
    kick() {
      if (running) again = true
      else running = run()
    },
    idle: () => running ?? Promise.resolve(),
  }
}
