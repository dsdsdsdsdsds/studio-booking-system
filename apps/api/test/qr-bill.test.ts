import { describe, expect, it } from 'vitest'
import { isQRReferenceValid, isSCORReferenceValid } from 'swissqrbill/utils'
import { createApp } from '../src/app'
import { deliverMail, manageUrl } from '../src/mail/delivery'
import {
  formatVatRate,
  includedVat,
  paymentReference,
  qrBillData,
  renderQrBill,
} from '../src/payment/qr-bill'
import { mailContext } from '../src/mail/delivery'
import type { PayeeConfig } from '../src/payment/qr-bill'
import { qrBillDocument } from '../src/payment/qr-bill-method'
import { NOW } from './fixtures'
import { confirmRequest, submitRequest } from '../src/requests/service'
import type { TenantConfig } from '../src/slots/repository'
import { tenantConfig } from './fixtures'
import { LINK_SECRET, MAIL_SETTINGS, anna, requestDeps } from './requests.fixtures'

// Example accounts from the SIX implementation guidelines, not real ones.
const IBAN = 'CH58 0079 1123 0008 8901 2'
const QR_IBAN = 'CH44 3199 9123 0008 8901 2'

const payee = (overrides: Partial<PayeeConfig> = {}): PayeeConfig => ({
  name: 'Pilates Beispiel',
  iban: IBAN,
  street: 'Musterweg',
  buildingNumber: '7',
  postalCode: '6300',
  city: 'Zug',
  country: 'CH',
  vat: null,
  ...overrides,
})

/** A tenant and, separately, who is paid by QR-bill (`null` = payment not set up). */
interface Setup {
  config: TenantConfig
  payee: PayeeConfig | null
}
const withPayee = (overrides: Partial<PayeeConfig> = {}): Setup => ({
  config: tenantConfig(),
  payee: payee(overrides),
})
const withoutPayee = (): Setup => ({ config: tenantConfig(), payee: null })

const request = { reference: 'A-7K3M9Q', amountRappen: 12000, currency: 'CHF' }
const input = { tenantSlug: 'default', requestId: 'request-1' }

describe('payment reference', () => {
  it('keeps the request number readable in a creditor reference for a normal IBAN', () => {
    const reference = paymentReference('A-7K3M9Q', IBAN)
    expect(reference).toMatch(/^RF\d{2}A7K3M9Q$/)
    expect(isSCORReferenceValid(reference!)).toBe(true)
  })

  it('makes a numeric QR reference for a QR-IBAN', () => {
    const reference = paymentReference('A-7K3M9Q', QR_IBAN)
    expect(reference).toMatch(/^\d{27}$/)
    expect(isQRReferenceValid(reference!)).toBe(true)
    // A=10, 7=07, K=20, 3=03, M=22, 9=09, Q=26
    expect(reference!.slice(0, 26)).toBe('00000000000010072003220926')
  })

  it('gives different requests different references', () => {
    expect(paymentReference('A-7K3M9Q', IBAN)).not.toBe(paymentReference('A-7K3M9R', IBAN))
    expect(paymentReference('A-7K3M9Q', QR_IBAN)).not.toBe(paymentReference('A-7K3M9R', QR_IBAN))
  })

  it('refuses what does not fit instead of cutting it off', () => {
    expect(paymentReference('A-' + 'X'.repeat(22), IBAN)).toBeNull()
    expect(paymentReference('A-' + 'X'.repeat(14), QR_IBAN)).toBeNull()
    expect(paymentReference('--', IBAN)).toBeNull()
  })
})

describe('QR-bill data', () => {
  it('carries account, amount in francs, reference and the request number as message', () => {
    expect(qrBillData(payee({ iban: 'ch58 0079 1123 0008 8901 2' }), request)).toEqual({
      creditor: {
        name: 'Pilates Beispiel',
        account: 'CH5800791123000889012',
        address: 'Musterweg',
        buildingNumber: '7',
        zip: '6300',
        city: 'Zug',
        country: 'CH',
      },
      currency: 'CHF',
      amount: 120,
      reference: paymentReference('A-7K3M9Q', IBAN),
      message: 'A-7K3M9Q',
    })
  })

  it.each([
    ['no payee', null, request],
    ['a mistyped IBAN', payee({ iban: 'CH58 0079 1123 0008 8901 3' }), request],
    ['a foreign IBAN', payee({ iban: 'DE89 3704 0044 0532 0130 00' }), request],
    ['something that is no IBAN', payee({ iban: 'Postkonto 80-1234-5' }), request],
    ['another currency', payee(), { ...request, currency: 'USD' }],
    ['nothing to pay', payee(), { ...request, amountRappen: 0 }],
  ])('makes no bill for %s', (_case, who, what) => {
    expect(qrBillData(who, what)).toBeNull()
  })

  it('renders a PDF, also for a QR-IBAN and without a street', async () => {
    for (const who of [payee(), payee({ iban: QR_IBAN, street: null, buildingNumber: null })]) {
      const pdf = await renderQrBill({
        data: qrBillData(who, request)!,
        language: 'DE',
        title: 'QR-Rechnung',
        sender: ['Pilates Beispiel'],
        rows: [['Preis', 'CHF 120.00']],
        paymentPart: true,
        createdAt: new Date(0),
      })
      expect(Buffer.from(pdf).subarray(0, 5).toString('latin1')).toBe('%PDF-')
      expect(pdf.length).toBeGreaterThan(2000)
    }
  })
})

describe('QR-bill in the confirmation', () => {
  async function confirmed(setup: Setup, locale: 'de' | 'en' = 'de') {
    const context = requestDeps(setup)
    const failures: string[] = []
    await submitRequest(context.deps, anna({ locale }))
    await confirmRequest(context.deps, input)
    await deliverMail({ ...context.mailDeps, onPaymentFailure: (r) => failures.push(r) }, 'default')
    return { mail: context.mailer.sent[2]!, failures }
  }

  it('attaches the bill and says so, in the language of the customer', async () => {
    const { mail, failures } = await confirmed(withPayee())
    expect(mail.attachments!.map((a) => [a.filename, a.contentType])).toEqual([
      ['termin.ics', 'text/calendar; charset=utf-8'],
      ['qr-rechnung-A-TEST1.pdf', 'application/pdf'],
    ])
    expect(Buffer.from(mail.attachments![1]!.content).subarray(0, 5).toString('latin1')).toBe(
      '%PDF-',
    )
    expect(mail.text).toContain(
      'Bezahlung: Die QR-Rechnung über CHF 140.00 findest du im Anhang (PDF), sie ist sofort fällig. Du kannst sie mit deiner E-Banking-App scannen.',
    )
    expect(mail.text).not.toContain('separat')
    expect(failures).toEqual([])

    const english = await confirmed(withPayee(), 'en')
    expect(english.mail.attachments![1]!.filename).toBe('qr-bill-A-TEST1.pdf')
    expect(english.mail.text).toContain(
      'Payment: the QR-bill for CHF 140.00 is attached (PDF) and due immediately. You can scan it with your banking app.',
    )
  })

  it('announces the payment details as long as no payee is set up', async () => {
    const { mail, failures } = await confirmed(withoutPayee())
    expect(mail.attachments!.map((a) => a.filename)).toEqual(['termin.ics'])
    expect(mail.text).toContain('Die Zahlungsinformationen erhältst du separat.')
    expect(failures).toEqual([])
  })

  it('sends no bill when the studio charges', async () => {
    const setup = withPayee()
    for (const location of setup.config.locations) {
      for (const studio of location.studios) studio.paymentRoute = 'via_studio'
    }
    const { mail, failures } = await confirmed(setup)
    expect(mail.attachments!.map((a) => a.filename)).toEqual(['termin.ics'])
    expect(mail.text).toContain('Die Bezahlung erfolgt direkt über das Studio.')
    expect(failures).toEqual([])
  })

  it('still confirms when the account is unusable, and reports it', async () => {
    const { mail, failures } = await confirmed(withPayee({ iban: 'CH58 0079 1123 0008 8901 3' }))
    expect(mail.attachments!.map((a) => a.filename)).toEqual(['termin.ics'])
    expect(mail.text).toContain('Die Zahlungsinformationen erhältst du separat.')
    expect(failures).toEqual(['A-TEST1'])
  })
})

describe('payment reference on the operator page', () => {
  async function page(setup: Setup, confirm: boolean) {
    const context = requestDeps(setup)
    const app = createApp({
      ...context.deps,
      tenantSlug: 'default',
      corsOrigins: ['https://example.test'],
      mail: MAIL_SETTINGS,
      linkSecret: LINK_SECRET,
    })
    await submitRequest(context.deps, anna())
    if (confirm) await confirmRequest(context.deps, input)
    const path = new URL(manageUrl(context.requests.requests[0]!, context.mailDeps)).pathname
    return (await app.request(path)).text()
  }

  it('is shown once the appointment is confirmed and a bill was possible', async () => {
    const reference = paymentReference('A-TEST1', IBAN)!
    const shown = await page(withPayee(), true)
    expect(shown).toContain('Zahlungsreferenz')
    expect(shown).toContain(reference.replace(/(.{4})(?=.)/g, '$1 '))
    expect(await page(withPayee(), false)).not.toContain('Zahlungsreferenz')
    expect(await page(withoutPayee(), true)).not.toContain('Zahlungsreferenz')
  })
})

describe('invoice details', () => {
  it('works out the VAT contained in a price', () => {
    expect(includedVat(14_000, 810)).toBe(1049) // 140.00 / 108.1 × 8.1 = 10.4903…
    expect(includedVat(18_000, 810)).toBe(1349)
    expect(includedVat(10_810, 810)).toBe(810)
    expect(includedVat(14_000, 260)).toBe(355)
    expect(formatVatRate(810)).toBe('8.1')
    expect(formatVatRate(800)).toBe('8')
  })

  async function document(setup: Setup, locale: 'de' | 'en') {
    const context = requestDeps(setup)
    await submitRequest(context.deps, anna({ locale }))
    await confirmRequest(context.deps, input)
    const mail = (await mailContext(context.mailDeps, setup.config, 'request-1'))!
    const { config, request, offer, location } = mail
    const claim = context.claim()!
    return qrBillDocument(setup.payee!, { config, request, offer, location, now: NOW, claim })!
      .document
  }

  it('names date, recipient and that the amount is due immediately', async () => {
    const bill = await document(withPayee(), 'de')
    expect(bill.title).toBe('Rechnung')
    expect(bill.sender).toEqual(['Pilates Beispiel', 'Musterweg 7', '6300 Zug'])
    expect(bill.rows).toEqual([
      ['Angebot', 'Einzelstunde (60 Min.)'],
      ['Termin', 'Mittwoch, 9. Dezember 2026, 10:00–11:00 Uhr'],
      ['Preis', 'CHF 140.00'],
      ['Anfragenummer', 'A-TEST1'],
      ['Rechnungsdatum', 'Montag, 7. Dezember 2026'],
      ['Rechnung an', 'Anna Muster'],
      ['Zahlung', 'Sofort fällig'],
    ])
  })

  it('shows VAT number, rate and amount when the payee is liable for VAT', async () => {
    const vat = { number: 'CHE-123.456.789 MWST', rateBasisPoints: 810 }
    const german = await document(withPayee({ vat }), 'de')
    expect(german.sender.at(-1)).toBe('CHE-123.456.789 MWST')
    expect(german.rows[2]).toEqual(['Preis', 'CHF 140.00 inkl. 8.1 % MWST (CHF 10.49)'])
    const english = await document(withPayee({ vat }), 'en')
    expect(english.title).toBe('Invoice')
    expect(english.rows[2]).toEqual(['Price', 'CHF 140.00 incl. 8.1 % VAT (CHF 10.49)'])
    expect(english.rows.at(-1)).toEqual(['Payment', 'Due immediately'])
    // The amount to pay stays the price: VAT is contained, not added.
    expect(english.data.amount).toBe(140)
  })
})
