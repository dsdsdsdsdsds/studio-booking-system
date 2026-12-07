import type { EpochMs } from '@studio-booking/core'
import type { Locale } from '../i18n/locale'
import type { MailAttachment } from '../mail/mailer'
import type { RequestRecord } from '../requests/repository'
import type { LocationConfig, OfferConfig, TenantConfig } from '../slots/repository'

/** A request as the booking part hands it to the payment part. */
export interface PaymentContext {
  config: TenantConfig
  request: RequestRecord
  offer: OfferConfig
  location: LocationConfig
  now: EpochMs
  /**
   * If the request belongs to a series: all its requests. A series is billed once, as a whole;
   * appointments booked later to make up for a cancelled one are not billed again.
   */
  series?: RequestRecord[]
}

/** What one invoice covers: a single request, or the appointments a series was booked with. */
export interface Billed {
  /** The id the claim is kept under: the request itself, or the first request of its series. */
  claimId: string
  /** Number of the invoice: the request number, for a series that of its first request. */
  reference: string
  amountRappen: number
  currency: string
  items: RequestRecord[]
}

export function billed(context: Pick<PaymentContext, 'request' | 'series'>): Billed {
  const { request, series } = context
  if (request.seriesId === null) {
    return {
      claimId: request.id,
      reference: request.reference,
      amountRappen: request.amountRappen,
      currency: request.currency,
      items: [request],
    }
  }
  const items = (series ?? [request]).filter((r) => !r.seriesReplacement)
  return {
    claimId: request.seriesId,
    reference:
      (series ?? []).find((r) => r.id === request.seriesId)?.reference ?? request.reference,
    amountRappen: items.reduce((sum, r) => sum + r.amountRappen, 0),
    currency: request.currency,
    items,
  }
}

/** Address the customer wants on the invoice. */
export interface BillingAddress {
  /** Street and building number in one line. */
  street: string
  postalCode: string
  city: string
  /** Two-letter country code. */
  country: string
}

/** What a customer owes the operator for one request, as kept by the payment part. */
export interface PaymentClaim {
  status: 'open' | 'paid'
  billingAddress: BillingAddress | null
}

/** A request together with its claim: what a payment method works with. */
export interface MethodContext extends PaymentContext {
  claim: PaymentClaim
}

/** What the confirmation tells the customer about paying. */
export interface PaymentInstructions {
  /** One or more sentences in the language of the customer (`request.locale`). */
  text: string
  /** E.g. a bill; may be empty for a method that only needs a link in the text. */
  attachments: MailAttachment[]
}

/**
 * One way to pay the operator – a QR-bill today, perhaps a payment link tomorrow. Only the
 * payment part (`payments.ts`) talks to it; the booking part never does.
 */
export interface PaymentMethod {
  /** Whether everything is set up so that customers can be told how to pay. */
  ready(tenantId: string): Promise<boolean>
  /**
   * How to pay an open claim, for the confirmation. `null` = the method is not set up; throws
   * if it is set up but the instructions cannot be produced.
   */
  instructions(context: MethodContext): Promise<PaymentInstructions | null>
  /** What helps the operator to match an incoming payment, as label/value in her language. */
  operatorDetails(context: MethodContext, locale: Locale): Promise<[label: string, value: string][]>
  /** Whether the method can issue an invoice showing the customer's address. */
  canInvoice(context: MethodContext): Promise<boolean>
  /** That invoice; `null` if there is none; throws if it should exist but cannot be produced. */
  invoice(context: MethodContext): Promise<MailAttachment | null>
}

/** No way to pay is set up: confirmations announce the payment details separately. */
export const noMethod: PaymentMethod = {
  ready: async () => false,
  instructions: async () => null,
  operatorDetails: async () => [],
  canInvoice: async () => false,
  invoice: async () => null,
}
