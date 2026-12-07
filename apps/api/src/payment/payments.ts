import type { Locale } from '../i18n/locale'
import type { MailAttachment } from '../mail/mailer'
import type { RequestRecord } from '../requests/repository'
import type { PaymentLedger } from './ledger'
import type { PaymentSettingsStore } from './settings'
import { billed } from './method'
import type {
  BillingAddress,
  MethodContext,
  PaymentContext,
  PaymentInstructions,
  PaymentMethod,
} from './method'

/**
 * Where a request stands, seen from the payment part:
 * `none` = nothing is owed (not an appointment, or cancelled in time), `via_studio` = the studio
 * charges the customer, `open` / `paid` = the customer pays the operator.
 */
export type PaymentState = 'none' | 'via_studio' | 'open' | 'paid'

/** Countries offered for the address on an invoice. */
export const BILLING_COUNTRIES = ['CH', 'LI', 'DE', 'AT', 'FR', 'IT'] as const

/**
 * The payment part as the booking part sees it – its only door. The booking part reports what
 * happens to a request (`due`, `waived`) and asks a few questions; who collects the money, what
 * is still open, how one pays and what an invoice looks like is decided and stored behind this
 * interface (ledger and method), separate from the requests.
 *
 * What the booking part keeps: the agreed price of a request (`amountRappen`) and its own rule
 * when a cancelled appointment stays owed (`cancellationFee`).
 */
export interface Payments {
  /** Whether customers can be told how to pay. */
  ready(tenantId: string): Promise<boolean>
  /** The request became an appointment (or stays owed): its amount is due from now on. */
  due(context: PaymentContext): Promise<void>
  /** The request was cancelled without anything being owed. */
  waived(context: PaymentContext): Promise<void>
  state(context: PaymentContext): Promise<PaymentState>
  /** Requests whose payment is open – their contact data must be kept. */
  owing(tenantId: string): Promise<string[]>
  /** Open → paid; `false` if nothing was open. */
  markPaid(context: PaymentContext): Promise<boolean>
  /** What the confirmation says about paying; `null` = to be announced separately. */
  instructions(context: PaymentContext): Promise<PaymentInstructions | null>
  /** Rows for the operator's page of the request, in her language. */
  operatorDetails(
    context: PaymentContext,
    locale: Locale,
  ): Promise<[label: string, value: string][]>
  canInvoice(context: PaymentContext): Promise<boolean>
  invoice(context: PaymentContext): Promise<MailAttachment | null>
  billingAddress(context: PaymentContext): Promise<BillingAddress | null>
  setBillingAddress(
    context: PaymentContext,
    address: BillingAddress,
  ): Promise<'ok' | 'invalid' | 'unavailable'>
  /** Removes personal data kept for these requests (their billing addresses). */
  forget(tenantId: string, requestIds: string[]): Promise<void>
}

/** Wording of the payment part that does not depend on the way of paying. */
const TEXTS: Record<Locale, { viaStudio: string; billingAddress: string }> = {
  en: {
    viaStudio: 'Payment is made directly through the studio.',
    billingAddress: 'Billing address',
  },
  de: {
    viaStudio: 'Die Bezahlung erfolgt direkt über das Studio.',
    billingAddress: 'Rechnungsadresse',
  },
}

/**
 * Something is owed for a confirmed appointment and for one that was cancelled too late. A
 * series stays owed as a whole: a cancelled appointment of it is made up for, never refunded.
 */
function billable(request: RequestRecord): boolean {
  return (
    request.seriesId !== null ||
    request.status === 'confirmed' ||
    (request.status === 'cancelled' && request.cancellationFee)
  )
}

/** Lengths as invoices and payment slips allow them. */
function validAddress(address: BillingAddress): boolean {
  return (
    address.street.length >= 1 &&
    address.street.length <= 70 &&
    address.postalCode.length >= 1 &&
    address.postalCode.length <= 16 &&
    address.city.length >= 1 &&
    address.city.length <= 35 &&
    (BILLING_COUNTRIES as readonly string[]).includes(address.country)
  )
}

export function createPayments(deps: {
  ledger: PaymentLedger
  method: PaymentMethod
  settings: PaymentSettingsStore
}): Payments {
  const { ledger, method, settings } = deps

  /** Whether the studio of the request charges the customer itself. */
  const studioCollects = async ({ request, config }: PaymentContext): Promise<boolean> => {
    if (request.studioId === null) return false
    const { studiosCollecting } = await settings.get(config.tenantId)
    return studiosCollecting.includes(request.studioId)
  }

  const state = async (context: PaymentContext): Promise<PaymentState> => {
    const { request, config, now } = context
    const claim = await ledger.find(config.tenantId, billed(context).claimId)
    // Money that was received stays received, whatever happens to the appointment.
    if (claim?.status === 'paid') return 'paid'
    if (!billable(request)) return 'none'
    if (claim) return 'open'
    if (await studioCollects(context)) return 'via_studio'
    // Safety net: `due` normally created the claim when the appointment was confirmed.
    await ledger.open(config.tenantId, billed(context).claimId, now)
    return 'open'
  }

  /** The request with its claim, if the customer pays the operator. */
  const withClaim = async (context: PaymentContext): Promise<MethodContext | null> => {
    const current = await state(context)
    if (current !== 'open' && current !== 'paid') return null
    const claim = await ledger.find(context.config.tenantId, billed(context).claimId)
    return claim ? { ...context, claim } : null
  }

  return {
    ready: (tenantId) => method.ready(tenantId),

    async due(context) {
      if (!billable(context.request) || (await studioCollects(context))) return
      await ledger.open(context.config.tenantId, billed(context).claimId, context.now)
    },

    async waived(context) {
      // One appointment of a series less changes nothing: the series is not refunded.
      if (context.request.seriesId !== null) return
      await ledger.release(context.config.tenantId, billed(context).claimId)
    },

    state,
    owing: (tenantId) => ledger.owing(tenantId),

    async markPaid(context) {
      if ((await state(context)) !== 'open') return false
      return ledger.markPaid(context.config.tenantId, billed(context).claimId, context.now)
    },

    async instructions(context) {
      const current = await state(context)
      if (current === 'via_studio') {
        return { text: TEXTS[context.request.locale].viaStudio, attachments: [] }
      }
      if (current !== 'open' || billed(context).amountRappen <= 0) return null
      const claimed = await withClaim(context)
      return claimed ? method.instructions(claimed) : null
    },

    async operatorDetails(context, locale) {
      const claimed = await withClaim(context)
      if (!claimed) return []
      const address = claimed.claim.billingAddress
      return [
        ...(await method.operatorDetails(claimed, locale)),
        ...(address
          ? [
              [
                TEXTS[locale].billingAddress,
                `${address.street}, ${address.postalCode} ${address.city}, ${address.country}`,
              ] as [string, string],
            ]
          : []),
      ]
    },

    async canInvoice(context) {
      const claimed = await withClaim(context)
      return claimed ? method.canInvoice(claimed) : false
    },

    async invoice(context) {
      const claimed = await withClaim(context)
      return claimed ? method.invoice(claimed) : null
    },

    async billingAddress(context) {
      const claim = await ledger.find(context.config.tenantId, billed(context).claimId)
      return claim?.billingAddress ?? null
    },

    async setBillingAddress(context, input) {
      const address = {
        street: input.street.trim(),
        postalCode: input.postalCode.trim(),
        city: input.city.trim(),
        country: input.country.trim().toUpperCase(),
      }
      if (!validAddress(address)) return 'invalid'
      const claimed = await withClaim(context)
      if (!claimed || !(await method.canInvoice(claimed))) return 'unavailable'
      const stored = await ledger.setBillingAddress(
        context.config.tenantId,
        billed(context).claimId,
        address,
      )
      return stored ? 'ok' : 'unavailable'
    },

    forget: (tenantId, requestIds) => ledger.forget(tenantId, requestIds),
  }
}
