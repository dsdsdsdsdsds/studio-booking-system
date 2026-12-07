import { describe, expect, it } from 'vitest'
import { createApp } from '../src/app'
import { customerUrl, deliverMail, manageUrl } from '../src/mail/delivery'
import { noMethod } from '../src/payment/method'
import type { PaymentContext, PaymentMethod } from '../src/payment/method'
import {
  RequestError,
  confirmRequest,
  markRequestPaid,
  requestInvoice,
  submitRequest,
} from '../src/requests/service'
import { LINK_SECRET, MAIL_SETTINGS, anna, requestDeps } from './requests.fixtures'

const input = { tenantSlug: 'default', requestId: 'request-1' }

/**
 * Another way to pay than the QR-bill: a payment link, no attachment, no invoice. It stands for
 * any future method and is written against the interface alone – the booking part must work
 * with it unchanged.
 */
function paymentLink(overrides: Partial<PaymentMethod> = {}) {
  const asked: { what: string; reference: string; amountRappen: number }[] = []
  const note = (what: string, context: PaymentContext) =>
    asked.push({
      what,
      reference: context.request.reference,
      amountRappen: context.request.amountRappen,
    })
  const method: PaymentMethod = {
    ready: async () => true,
    instructions: async (context) => {
      note('instructions', context)
      return {
        text: `Pay here: https://pay.example.test/${context.request.reference}`,
        attachments: [],
      }
    },
    operatorDetails: async (context) => [['Provider ID', `pl_${context.request.reference}`]],
    canInvoice: async () => false,
    invoice: async () => null,
    ...overrides,
  }
  return { method, asked }
}

async function confirmed(
  payment: PaymentMethod,
  configure?: (c: ReturnType<typeof requestDeps>) => void,
) {
  const context = requestDeps({ method: payment })
  configure?.(context)
  const failures: string[] = []
  const app = createApp({
    ...context.deps,
    tenantSlug: 'default',
    corsOrigins: ['https://example.test'],
    mail: MAIL_SETTINGS,
    linkSecret: LINK_SECRET,
  })
  await submitRequest(context.deps, anna())
  await confirmRequest(context.deps, input)
  const mailDeps = { ...context.mailDeps, onPaymentFailure: (r: string) => failures.push(r) }
  await deliverMail(mailDeps, 'default')
  const stored = context.requests.requests[0]!
  const page = async (url: string) => (await app.request(new URL(url).pathname)).text()
  return {
    ...context,
    mailDeps,
    failures,
    confirmation: context.mailer.sent[2]!,
    operatorPage: () => page(manageUrl(stored, context.mailDeps)),
    customerPage: () => page(customerUrl(stored, context.mailDeps)),
  }
}

describe('payment is exchangeable behind its interface', () => {
  it('puts whatever the method says into the confirmation', async () => {
    const { method, asked } = paymentLink()
    const { confirmation, failures } = await confirmed(method)
    expect(confirmation.text).toContain('Pay here: https://pay.example.test/A-TEST1')
    expect(confirmation.text).not.toContain('separat')
    expect(confirmation.attachments!.map((a) => a.filename)).toEqual(['termin.ics'])
    // The booking part hands over the request with its amount; nothing else is needed.
    expect(asked).toEqual([{ what: 'instructions', reference: 'A-TEST1', amountRappen: 14000 }])
    expect(failures).toEqual([])
  })

  it('shows the operator what the method offers to match a payment', async () => {
    const { operatorPage } = await confirmed(paymentLink().method)
    const page = await operatorPage()
    expect(page).toContain('Provider ID')
    expect(page).toContain('pl_A-TEST1')
  })

  it('offers no invoice with address if the method has none', async () => {
    const { customerPage, deps } = await confirmed(paymentLink().method)
    expect(await customerPage()).not.toContain('Rechnung mit deiner Adresse')
    const address = { street: 'Seeweg 3', postalCode: '6300', city: 'Zug', country: 'CH' }
    await expect(requestInvoice(deps, { ...input, address })).rejects.toBeInstanceOf(RequestError)
  })

  it('does not ask the method when the studio charges or nothing is owed any more', async () => {
    const viaStudio = paymentLink()
    const charged = await confirmed(viaStudio.method, ({ config }) => {
      for (const location of config.locations) {
        for (const studio of location.studios) studio.paymentRoute = 'via_studio'
      }
    })
    expect(viaStudio.asked).toEqual([])
    expect(charged.confirmation.text).toContain('Die Bezahlung erfolgt direkt über das Studio.')
    expect(await charged.operatorPage()).not.toContain('Provider ID')
  })

  it('records «paid» in the payment part, whoever reports it', async () => {
    // A method that learns about a payment itself would report it the way the operator does.
    const { deps, claim, requests } = await confirmed(paymentLink().method)
    expect(claim()?.status).toBe('open')
    await markRequestPaid(deps, input)
    expect(claim()?.status).toBe('paid')
    // The request itself carries nothing about payment.
    expect(Object.keys(requests.requests[0]!).filter((k) => /pay|bill/i.test(k))).toEqual([])
  })

  it('still confirms when the method fails, and reports it', async () => {
    const { method } = paymentLink({
      instructions: async () => {
        throw new Error('provider down')
      },
    })
    const { confirmation, failures } = await confirmed(method)
    expect(confirmation.text).toContain('Die Zahlungsinformationen erhältst du separat.')
    expect(failures).toEqual(['A-TEST1'])
  })

  it('works without any payment method at all', async () => {
    const { confirmation, failures, operatorPage, customerPage } = await confirmed(noMethod)
    expect(confirmation.text).toContain('Die Zahlungsinformationen erhältst du separat.')
    expect(confirmation.attachments!.map((a) => a.filename)).toEqual(['termin.ics'])
    expect(failures).toEqual([])
    expect(await operatorPage()).toContain('Zahlung')
    expect(await customerPage()).not.toContain('Rechnung mit deiner Adresse')
  })
})
