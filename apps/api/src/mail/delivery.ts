import { DAY, HOUR, MINUTE } from '@studio-booking/core'
import type { EpochMs } from '@studio-booking/core'
import { signCustomerToken, signManageToken } from '../links/tokens'
import type { MailKind, RequestRecord, RequestsRepository } from '../requests/repository'
import type { SlotsRepository, TenantConfig } from '../slots/repository'
import type { Mailer } from './mailer'
import type { MailOutbox } from './outbox'
import { renderQrBill } from '../payment/qr-bill'
import { confirmationBill, renderMail } from './templates'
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
  /** Called with the request number when a QR-bill could not be created (for the log). */
  onBillFailure?: (reference: string) => void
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
  deps: Pick<MailDeps, 'requests' | 'mail' | 'linkSecret'>,
  config: TenantConfig,
  requestId: string,
): Promise<MailContext | null> {
  const request = await deps.requests.findRequest(config.tenantId, requestId)
  if (!request) return null
  const location = config.locations.find((l) => l.id === request.locationId)
  const offer = config.offers.find((o) => o.id === request.offerId)
  if (!location || !offer) return null
  const lastChange = await deps.requests.lastStatusChange(config.tenantId, request.id)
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
    bill: null,
  }
}

/**
 * Creates the QR-bill of a confirmation. A bill that cannot be created must not hold back the
 * confirmation itself: the e-mail then announces the payment details instead.
 */
async function attachBill(deps: MailDeps, context: MailContext): Promise<MailContext> {
  const { request, config } = context
  // Nothing to pay here, or the payee is not set up yet.
  if (request.paymentStatus === 'not_applicable' || request.amountRappen <= 0 || !config.payee)
    return context
  const bill = confirmationBill(context, deps.now())
  if (!bill) {
    deps.onBillFailure?.(request.reference)
    return context
  }
  try {
    return {
      ...context,
      bill: {
        filename: bill.filename,
        content: await renderQrBill(bill.document),
        contentType: 'application/pdf',
      },
    }
  } catch {
    deps.onBillFailure?.(context.request.reference)
    return context
  }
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
    const context =
      loaded && (mail.kind === 'request_confirmed_customer' || mail.kind === 'invoice_customer')
        ? await attachBill(deps, loaded)
        : loaded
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
