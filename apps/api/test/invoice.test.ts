import { DAY } from '@studio-booking/core'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app'
import { customerUrl, deliverMail, mailContext, manageUrl } from '../src/mail/delivery'
import type { PayeeConfig } from '../src/payment/qr-bill'
import { qrBillDocument } from '../src/payment/qr-bill-method'
import {
  RequestError,
  applyRetention,
  confirmRequest,
  markRequestPaid,
  requestInvoice,
  submitRequest,
} from '../src/requests/service'
import type { TenantConfig } from '../src/slots/repository'
import { NOW, tenantConfig } from './fixtures'
import { LINK_SECRET, MAIL_SETTINGS, anna, requestDeps } from './requests.fixtures'

/** A tenant and, separately, who is paid by QR-bill (`null` = payment not set up). */
interface Setup {
  config: TenantConfig
  payee: PayeeConfig | null
}

// Example account from the SIX implementation guidelines, not a real one.
function billing(): Setup & { payee: PayeeConfig } {
  return {
    config: tenantConfig(),
    payee: {
      name: 'Pilates Beispiel',
      iban: 'CH58 0079 1123 0008 8901 2',
      street: 'Musterweg',
      buildingNumber: '7',
      postalCode: '6300',
      city: 'Zug',
      country: 'CH',
      vat: null,
    },
  }
}
const noBilling = (): Setup => ({ config: tenantConfig(), payee: null })

const input = { tenantSlug: 'default', requestId: 'request-1' }
const address = { street: 'Seeweg 3', postalCode: '6300', city: 'Zug', country: 'CH' }

async function confirmedRequest(setup: Setup = billing()) {
  const context = requestDeps(setup)
  await submitRequest(context.deps, anna())
  await confirmRequest(context.deps, input)
  await deliverMail(context.mailDeps, 'default')
  context.mailer.sent.length = 0
  const document = async () => {
    const mail = (await mailContext(context.mailDeps, setup.config, 'request-1'))!
    const { config, request, offer, location } = mail
    const now = context.clock.now
    const claim = context.claim()!
    return qrBillDocument(setup.payee!, { config, request, offer, location, now, claim })?.document
  }
  return { ...context, document }
}

const code = (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (error: unknown) => (error instanceof RequestError ? error.code : 'other error'),
  )

describe('invoice with the address of the customer', () => {
  it('stores the address and e-mails the invoice again', async () => {
    const { deps, mailDeps, mailer, claim, document } = await confirmedRequest()
    await requestInvoice(deps, { ...input, address: { ...address, street: '  Seeweg 3 ' } })
    // Kept by the payment part, not with the request.
    expect(claim()?.billingAddress).toEqual(address)

    await deliverMail(mailDeps, 'default')
    expect(mailer.sent).toHaveLength(1)
    const mail = mailer.sent[0]!
    expect(mail.to).toBe('anna@example.test')
    expect(mail.subject).toBe('Deine Rechnung zur Anfrage A-TEST1')
    expect(mail.text).toBe(
      [
        'Hallo Anna Muster',
        '',
        'Wie gewünscht findest du die Rechnung mit deiner Adresse im Anhang (PDF).',
        '',
        'Freundliche Grüsse',
        'Pilates Beispiel',
      ].join('\n'),
    )
    expect(mail.attachments!.map((a) => [a.filename, a.contentType])).toEqual([
      ['qr-rechnung-A-TEST1.pdf', 'application/pdf'],
    ])

    const bill = (await document())!
    expect(bill.rows).toContainEqual(['Rechnung an', 'Anna Muster, Seeweg 3, 6300 Zug'])
    expect(bill.rows.at(-1)).toEqual(['Zahlung', 'Sofort fällig'])
    expect(bill.paymentPart).toBe(true)
    expect(bill.data.debtor).toEqual({
      name: 'Anna Muster',
      address: 'Seeweg 3',
      zip: '6300',
      city: 'Zug',
      country: 'CH',
    })
  })

  it('writes in English to a customer who used the English form', async () => {
    const context = requestDeps(billing())
    await submitRequest(context.deps, anna({ locale: 'en' }))
    await confirmRequest(context.deps, input)
    await requestInvoice(context.deps, { ...input, address })
    await deliverMail(context.mailDeps, 'default')
    const mail = context.mailer.sent.at(-1)!
    expect(mail.subject).toBe('Your invoice for request A-TEST1')
    expect(mail.text).toContain(
      'As requested, you will find the invoice with your address attached (PDF).',
    )
    expect(mail.attachments![0]!.filename).toBe('qr-bill-A-TEST1.pdf')
  })

  it('names the country for an address abroad', async () => {
    const { deps, document } = await confirmedRequest()
    await requestInvoice(deps, {
      ...input,
      address: { street: 'Isarweg 1', postalCode: '80331', city: 'München', country: 'de' },
    })
    expect((await document())!.rows).toContainEqual([
      'Rechnung an',
      'Anna Muster, Isarweg 1, DE-80331 München',
    ])
  })

  it('comes without the payment part once the appointment is paid', async () => {
    const { deps, mailDeps, mailer, document } = await confirmedRequest()
    await markRequestPaid(deps, input)
    await requestInvoice(deps, { ...input, address })
    const bill = (await document())!
    expect(bill.paymentPart).toBe(false)
    expect(bill.rows.at(-1)).toEqual(['Zahlung', 'Bezahlt'])
    await deliverMail(mailDeps, 'default')
    expect(mailer.sent).toHaveLength(1)
  })

  it.each([
    ['no street', { ...address, street: '  ' }],
    ['no postal code', { ...address, postalCode: '' }],
    ['no town', { ...address, city: '' }],
    ['a street that is too long', { ...address, street: 'x'.repeat(71) }],
    ['a town that is too long', { ...address, city: 'x'.repeat(36) }],
    ['a country that is not offered', { ...address, country: 'US' }],
  ])('refuses %s', async (_case, invalid) => {
    const { deps, requests, claim } = await confirmedRequest()
    expect(await code(requestInvoice(deps, { ...input, address: invalid }))).toBe('invalid_address')
    expect(claim()?.billingAddress).toBeNull()
    expect(requests.outbox.filter((m) => m.kind === 'invoice_customer')).toHaveLength(0)
  })

  it('is only possible for a confirmed appointment that is paid directly', async () => {
    const open = requestDeps(billing())
    await submitRequest(open.deps, anna())
    expect(await code(requestInvoice(open.deps, { ...input, address }))).toBe('not_open')

    const withoutPayee = await confirmedRequest(noBilling())
    expect(await code(requestInvoice(withoutPayee.deps, { ...input, address }))).toBe('not_open')

    const viaStudio = billing()
    for (const location of viaStudio.config.locations) {
      for (const studio of location.studios) studio.paymentRoute = 'via_studio'
    }
    const charged = await confirmedRequest(viaStudio)
    expect(await code(requestInvoice(charged.deps, { ...input, address }))).toBe('not_open')

    expect(await code(requestInvoice(open.deps, { ...input, requestId: 'nope', address }))).toBe(
      'not_found',
    )
  })

  it('removes the address together with the contact data', async () => {
    const { deps, clock, requests, claim } = await confirmedRequest()
    await requestInvoice(deps, { ...input, address })
    await markRequestPaid(deps, input)
    clock.now = NOW + 70 * DAY
    await applyRetention(deps, 'default')
    expect(requests.requests[0]).toMatchObject({ customerName: 'Anna Muster', customerEmail: null })
    // The payment part forgets the address, but not that it was paid.
    expect(claim()).toEqual({ status: 'paid', billingAddress: null })
    // Afterwards there is nobody to send an invoice to.
    expect(await code(requestInvoice(deps, { ...input, address }))).toBe('not_open')
  })
})

describe('invoice form on the customer page', () => {
  async function setup(tenant: Setup = billing(), confirm = true) {
    const context = requestDeps(tenant)
    let kicks = 0
    const app = createApp({
      ...context.deps,
      tenantSlug: 'default',
      corsOrigins: ['https://example.test'],
      mail: MAIL_SETTINGS,
      linkSecret: LINK_SECRET,
      onMailQueued: () => kicks++,
    })
    await submitRequest(context.deps, anna())
    if (confirm) await confirmRequest(context.deps, input)
    const stored = context.requests.requests[0]!
    const path = new URL(customerUrl(stored, context.mailDeps)).pathname
    const operatorPath = new URL(manageUrl(stored, context.mailDeps)).pathname
    const post = (fields: Record<string, string>) =>
      app.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields).toString(),
      })
    const page = async (target = path) => (await app.request(target)).text()
    return { ...context, post, page, path, operatorPath, kicks: () => kicks }
  }

  it('is offered only when an invoice is possible', async () => {
    expect(await (await setup()).page()).toContain('Rechnung mit deiner Adresse')
    expect(await (await setup(billing(), false)).page()).not.toContain('Rechnung mit')
    expect(await (await setup(noBilling())).page()).not.toContain('Rechnung mit')
  })

  it('stores the address on the button, sends the invoice and shows it to the operator', async () => {
    const { post, page, path, operatorPath, requests, kicks, claim } = await setup()
    const before = kicks()
    const response = await post({
      action: 'invoice',
      street: 'Seeweg 3 <b>',
      postalCode: '6300',
      city: 'Zug',
      country: 'CH',
    })
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe(`${path}?done=invoice`)
    expect(kicks()).toBe(before + 1)
    expect(claim()?.billingAddress?.street).toBe('Seeweg 3 <b>')
    expect(requests.outbox.filter((m) => m.kind === 'invoice_customer')).toHaveLength(1)

    const shown = await page(`${path}?done=invoice`)
    expect(shown).toContain('Die Rechnung ist unterwegs an deine E-Mail-Adresse.')
    // Pre-filled for a correction, and escaped.
    expect(shown).toContain('value="Seeweg 3 &lt;b&gt;"')
    expect(shown).not.toContain('<b>"')
    expect(await page(operatorPath)).toContain('Seeweg 3 &lt;b&gt;, 6300 Zug, CH')
  })

  it('asks again when the address is incomplete', async () => {
    const { post, page, path, claim } = await setup()
    const response = await post({ action: 'invoice', street: '', postalCode: '6300', city: 'Zug' })
    expect(response.headers.get('location')).toBe(`${path}?failed=invalid_address`)
    expect(claim()?.billingAddress).toBeNull()
    expect(await page(`${path}?failed=invalid_address`)).toContain(
      'Bitte fülle Strasse, PLZ und Ort aus.',
    )
  })
})
