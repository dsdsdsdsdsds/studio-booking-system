import type { EpochMs } from '@studio-booking/core'
import type { Locale } from '../i18n/locale'
import type { MailAttachment } from '../mail/mailer'
import type { RequestRecord } from '../requests/repository'
import type { LocationConfig, OfferConfig, TenantConfig } from '../slots/repository'

/**
 * The seam between booking and payment. The booking part (requests, e-mails, pages) only ever
 * talks to this interface; how a customer pays – a QR-bill today, perhaps a payment link
 * tomorrow – is decided by the implementation behind it and can be exchanged without touching
 * the booking part.
 *
 * What stays with the booking part: the amount of a request (`amountRappen`, copied from the
 * offer when the request is made), whether the customer pays the operator at all (payment route
 * of the studio) and the payment status `open` / `paid`. A method that learns about payments
 * itself (e.g. through a provider's notification) marks a request as paid through
 * `markRequestPaid`, like the operator does by hand today.
 */
export interface PaymentContext {
  config: TenantConfig
  /** A request the customer pays to the operator directly. */
  request: RequestRecord
  offer: OfferConfig
  location: LocationConfig
  now: EpochMs
}

/** What the confirmation tells the customer about paying. */
export interface PaymentInstructions {
  /** One or more sentences in the language of the customer (`request.locale`). */
  text: string
  /** E.g. a bill; may be empty for a method that only needs a link in the text. */
  attachments: MailAttachment[]
}

export interface PaymentMethod {
  /** Whether everything is set up so that customers can be told how to pay. */
  ready(tenantId: string): Promise<boolean>
  /**
   * How to pay this request, for the confirmation. `null` = payment is not set up (the
   * confirmation then announces the details separately); throws if it is set up but the
   * instructions cannot be produced (the operator is told, the confirmation still goes out).
   */
  instructions(context: PaymentContext): Promise<PaymentInstructions | null>
  /** What helps the operator to match an incoming payment, as label/value in her language. */
  operatorDetails(
    context: PaymentContext,
    locale: Locale,
  ): Promise<[label: string, value: string][]>
  /** Whether the customer can ask for an invoice showing their address (`request.billingAddress`). */
  canInvoice(context: PaymentContext): Promise<boolean>
  /** That invoice; `null` if there is none; throws if it should exist but cannot be produced. */
  invoice(context: PaymentContext): Promise<MailAttachment | null>
}

/** No payment set up: confirmations announce the payment details separately. */
export const noPayment: PaymentMethod = {
  ready: async () => false,
  instructions: async () => null,
  operatorDetails: async () => [],
  canInvoice: async () => false,
  invoice: async () => null,
}
