import PDFDocument from 'pdfkit'
import { SwissQRBill } from 'swissqrbill/pdf'
import {
  calculateQRReferenceChecksum,
  calculateSCORReferenceChecksum,
  isIBANValid,
  isQRIBAN,
} from 'swissqrbill/utils'

/** Account and address printed on the QR-bill. */
export interface PayeeConfig {
  name: string
  /** IBAN or QR-IBAN, as entered (validated when a bill is created). */
  iban: string
  street: string | null
  buildingNumber: string | null
  postalCode: string
  city: string
  /** Two-letter country code. */
  country: string
  /** VAT number and the rate contained in the prices (810 = 8.1 %); both or neither. */
  vat: { number: string; rateBasisPoints: number } | null
}

/** What is encoded in the QR code and printed on the payment part. */
export interface QrBillData {
  creditor: {
    name: string
    account: string
    address: string
    buildingNumber?: string
    zip: string
    city: string
    country: string
  }
  currency: 'CHF' | 'EUR'
  /** In francs resp. euros. */
  amount: number
  reference: string
  /** Shown to the payer and in the account statement: the request number. */
  message: string
  /** Only if the customer gave an address for the invoice. */
  debtor?: { name: string; address: string; zip: string; city: string; country: string }
}

export interface QrBillDocument {
  data: QrBillData
  language: 'DE' | 'EN'
  title: string
  /** Sender shown above the title. */
  sender: string[]
  /** Label/value pairs describing what is being paid. */
  rows: [label: string, value: string][]
  /** `false` for an invoice that is already paid: no payment part, so nobody pays twice. */
  paymentPart: boolean
  createdAt: Date
}

/** VAT contained in a price that includes it, in Rappen (rate in hundredths of a percent). */
export function includedVat(amountRappen: number, rateBasisPoints: number): number {
  return Math.round((amountRappen * rateBasisPoints) / (10_000 + rateBasisPoints))
}

/** `8.1` for 810, `2.6` for 260, `8` for 800. */
export function formatVatRate(rateBasisPoints: number): string {
  return String(rateBasisPoints / 100)
}

function compact(value: string): string {
  return value.replace(/\s+/g, '').toUpperCase()
}

/**
 * Payment reference derived from the request number, so that an incoming payment can be matched.
 * A QR-IBAN requires a numeric QR reference (27 digits); a normal IBAN takes a creditor reference
 * (ISO 11649, `RF…`) that contains the request number in readable form.
 */
export function paymentReference(requestReference: string, iban: string): string | null {
  const code = requestReference.replace(/[^0-9a-z]/gi, '').toUpperCase()
  if (code.length === 0) return null
  if (isQRIBAN(compact(iban))) {
    // Digits stay, letters become 10–35: unique and reversible.
    const digits = [...code].map((c) => String(parseInt(c, 36)).padStart(2, '0')).join('')
    if (digits.length > 26) return null
    const body = digits.padStart(26, '0')
    return body + calculateQRReferenceChecksum(body)
  }
  if (code.length > 21) return null
  return `RF${calculateSCORReferenceChecksum(code)}${code}`
}

/** A valid IBAN (or QR-IBAN) of a Swiss or Liechtenstein account – the only kind a QR-bill takes. */
export function isUsableIban(iban: string): boolean {
  const account = compact(iban)
  return /^(CH|LI)\d{2}[0-9A-Z]{17}$/.test(account) && isIBANValid(account)
}

/**
 * Data of the bill, or `null` if no valid bill can be made: account missing or not a Swiss or
 * Liechtenstein IBAN, currency other than CHF/EUR, nothing to pay.
 */
export function qrBillData(
  payee: PayeeConfig | null,
  request: { reference: string; amountRappen: number; currency: string },
  debtor?: QrBillData['debtor'],
): QrBillData | null {
  if (!payee) return null
  const account = compact(payee.iban)
  if (!isUsableIban(account)) return null
  if (request.currency !== 'CHF' && request.currency !== 'EUR') return null
  if (!Number.isInteger(request.amountRappen) || request.amountRappen <= 0) return null
  const reference = paymentReference(request.reference, account)
  if (!reference) return null
  return {
    creditor: {
      name: payee.name,
      account,
      address: payee.street ?? '',
      ...(payee.buildingNumber ? { buildingNumber: payee.buildingNumber } : {}),
      zip: payee.postalCode,
      city: payee.city,
      country: compact(payee.country),
    },
    currency: request.currency,
    amount: request.amountRappen / 100,
    reference,
    message: request.reference,
    ...(debtor ? { debtor: { ...debtor, country: compact(debtor.country) } } : {}),
  }
}

/** One A4 page: a short heading and the payment part with the QR code at the bottom. */
export function renderQrBill(document: QrBillDocument): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    try {
      // Throws if the data does not make a valid bill.
      const bill = new SwissQRBill(document.data, { language: document.language })
      const pdf = new PDFDocument({
        size: 'A4',
        margin: 56,
        info: { Title: document.title, CreationDate: document.createdAt },
      })
      const chunks: Buffer[] = []
      pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
      pdf.on('end', () => resolve(Buffer.concat(chunks)))
      pdf.on('error', reject)

      pdf.font('Helvetica').fontSize(10)
      for (const line of document.sender) pdf.text(line)
      pdf.moveDown(3)
      pdf.font('Helvetica-Bold').fontSize(16).text(document.title)
      pdf.moveDown(1)
      pdf.fontSize(10)
      const top = pdf.y
      const labelWidth = 110
      let y = top
      for (const [label, value] of document.rows) {
        pdf.font('Helvetica-Bold').text(label, 56, y, { width: labelWidth })
        pdf.font('Helvetica').text(value, 56 + labelWidth, y, { width: 360 })
        y = pdf.y + 4
      }
      if (document.paymentPart) bill.attachTo(pdf)
      pdf.end()
    } catch (error) {
      reject(error instanceof Error ? error : new Error('QR-bill could not be created'))
    }
  })
}
