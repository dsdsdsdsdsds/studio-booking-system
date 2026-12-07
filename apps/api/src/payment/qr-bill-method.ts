import { formatReference } from 'swissqrbill/utils'
import { localized } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import { formatAppointment, formatDate, formatMoney } from '../mail/format'
import type { MailAttachment } from '../mail/mailer'
import { billed } from './method'
import type { MethodContext, PaymentInstructions, PaymentMethod } from './method'
import { formatVatRate, includedVat, qrBillData, renderQrBill } from './qr-bill'
import type { PayeeConfig, QrBillDocument } from './qr-bill'
import type { PaymentSettings } from './settings'

/** Wording of the QR-bill and of what is said about it, per language. */
interface Texts {
  instructions: (amount: string) => string
  title: string
  filename: (reference: string) => string
  offer: string
  date: string
  price: string
  reference: string
  minutes: string
  invoiceDate: string
  billedTo: string
  terms: string
  dueNow: string
  paid: string
  priceWithVat: (amount: string, rate: string, vat: string) => string
  paymentReference: string
}

const TEXTS: Record<Locale, Texts> = {
  en: {
    instructions: (amount) =>
      `Payment: the QR-bill for ${amount} is attached (PDF) and due immediately. You can scan it with your banking app.`,
    title: 'Invoice',
    filename: (reference) => `qr-bill-${reference}.pdf`,
    offer: 'Offer',
    date: 'Date',
    price: 'Price',
    reference: 'Request number',
    minutes: 'min',
    invoiceDate: 'Invoice date',
    billedTo: 'Billed to',
    terms: 'Payment',
    dueNow: 'Due immediately',
    paid: 'Paid',
    priceWithVat: (amount, rate, vat) => `${amount} incl. ${rate} % VAT (${vat})`,
    paymentReference: 'Payment reference',
  },
  de: {
    instructions: (amount) =>
      `Bezahlung: Die QR-Rechnung über ${amount} findest du im Anhang (PDF), sie ist sofort fällig. Du kannst sie mit deiner E-Banking-App scannen.`,
    title: 'Rechnung',
    filename: (reference) => `qr-rechnung-${reference}.pdf`,
    offer: 'Angebot',
    date: 'Termin',
    price: 'Preis',
    reference: 'Anfragenummer',
    minutes: 'Min.',
    invoiceDate: 'Rechnungsdatum',
    billedTo: 'Rechnung an',
    terms: 'Zahlung',
    dueNow: 'Sofort fällig',
    paid: 'Bezahlt',
    priceWithVat: (amount, rate, vat) => `${amount} inkl. ${rate} % MWST (${vat})`,
    paymentReference: 'Zahlungsreferenz',
  },
}

/** The payee of the QR-bill from the payment settings; `null` while it is not set up. */
export function payeeFromSettings(settings: PaymentSettings): PayeeConfig | null {
  const { payeeName, payeeIban, payeePostalCode, payeeCity } = settings
  if (!payeeName || !payeeIban || !payeePostalCode || !payeeCity) return null
  return {
    name: payeeName,
    iban: payeeIban,
    street: settings.payeeStreet,
    buildingNumber: settings.payeeBuildingNumber,
    postalCode: payeePostalCode,
    city: payeeCity,
    country: settings.payeeCountry,
    vat:
      settings.vatNumber && settings.vatRateBasisPoints !== null && settings.vatRateBasisPoints > 0
        ? { number: settings.vatNumber, rateBasisPoints: settings.vatRateBasisPoints }
        : null,
  }
}

/**
 * The invoice with QR-bill for one request, in the customer's language – or `null` if the
 * payee's account does not make a valid bill. With a billing address the customer appears as
 * debtor; once paid, the invoice comes without the payment part.
 */
export function qrBillDocument(
  payee: PayeeConfig,
  context: MethodContext,
): { filename: string; document: QrBillDocument } | null {
  const { request, offer, location, now, claim } = context
  const bill = billed(context)
  const billing = claim.billingAddress
  const data = qrBillData(
    payee,
    bill,
    billing && request.customerName
      ? {
          name: request.customerName.slice(0, 70),
          address: billing.street,
          zip: billing.postalCode,
          city: billing.city,
          country: billing.country,
        }
      : undefined,
  )
  if (!data) return null
  const locale = request.locale
  const t = TEXTS[locale]
  const price = formatMoney(bill.amountRappen, bill.currency)
  const billedAddress = billing
    ? [
        billing.street,
        `${billing.country === 'CH' ? '' : `${billing.country}-`}${billing.postalCode} ${billing.city}`,
      ]
    : []
  const zone = (item: (typeof bill.items)[number]) =>
    context.config.locations.find((l) => l.id === item.locationId)?.timezone ?? location.timezone
  const rows: [string, string][] = [
    [
      t.offer,
      `${bill.items.length > 1 ? `${bill.items.length} × ` : ''}${localized(offer.name, offer.nameI18n, locale)} (${request.durationMinutes} ${t.minutes})`,
    ],
    // One line per appointment; a series lists all it was booked with.
    ...bill.items.map((item): [string, string] => [
      t.date,
      formatAppointment(item.startsAt, item.endsAt, zone(item), locale),
    ]),
    [
      t.price,
      payee.vat
        ? t.priceWithVat(
            price,
            formatVatRate(payee.vat.rateBasisPoints),
            formatMoney(includedVat(bill.amountRappen, payee.vat.rateBasisPoints), bill.currency),
          )
        : price,
    ],
    [t.reference, bill.reference],
    [t.invoiceDate, formatDate(now, location.timezone, locale)],
  ]
  if (request.customerName) {
    rows.push([t.billedTo, [request.customerName, ...billedAddress].join(', ')])
  }
  rows.push([t.terms, claim.status === 'paid' ? t.paid : t.dueNow])
  return {
    filename: t.filename(bill.reference),
    document: {
      data,
      language: locale === 'de' ? 'DE' : 'EN',
      title: t.title,
      sender: [
        payee.name,
        [payee.street, payee.buildingNumber].filter(Boolean).join(' '),
        `${payee.postalCode} ${payee.city}`,
        payee.vat?.number ?? '',
      ].filter((line) => line.length > 0),
      rows,
      paymentPart: claim.status === 'open',
      createdAt: new Date(now),
    },
  }
}

/**
 * Payment by Swiss QR-bill (Pflichtenheft 11.2): the confirmation carries an invoice with
 * payment part as PDF; the operator finds the payment by its reference and marks it as paid by
 * hand. Everything specific to the QR-bill lives here and in `qr-bill.ts`.
 */
export class QrBillPayment implements PaymentMethod {
  constructor(private readonly loadPayee: (tenantId: string) => Promise<PayeeConfig | null>) {}

  async ready(tenantId: string): Promise<boolean> {
    const payee = await this.loadPayee(tenantId)
    return qrBillData(payee, { reference: 'A-0', amountRappen: 100, currency: 'CHF' }) !== null
  }

  private async bill(context: MethodContext): Promise<MailAttachment | null> {
    const payee = await this.loadPayee(context.config.tenantId)
    if (!payee) return null
    const bill = qrBillDocument(payee, context)
    if (!bill) throw new Error('The payee settings do not make a valid QR-bill')
    return {
      filename: bill.filename,
      content: await renderQrBill(bill.document),
      contentType: 'application/pdf',
    }
  }

  async instructions(context: MethodContext): Promise<PaymentInstructions | null> {
    const bill = await this.bill(context)
    if (!bill) return null
    const { amountRappen, currency } = billed(context)
    return {
      text: TEXTS[context.request.locale].instructions(formatMoney(amountRappen, currency)),
      attachments: [bill],
    }
  }

  async operatorDetails(context: MethodContext, locale: Locale): Promise<[string, string][]> {
    const payee = await this.loadPayee(context.config.tenantId)
    const data = qrBillData(payee, billed(context))
    // The reference printed on the bill, to find the payment in the account statement.
    return data ? [[TEXTS[locale].paymentReference, formatReference(data.reference)]] : []
  }

  async canInvoice(context: MethodContext): Promise<boolean> {
    const payee = await this.loadPayee(context.config.tenantId)
    return qrBillData(payee, billed(context)) !== null
  }

  invoice(context: MethodContext): Promise<MailAttachment | null> {
    return this.bill(context)
  }
}
