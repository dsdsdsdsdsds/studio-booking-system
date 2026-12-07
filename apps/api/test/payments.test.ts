import { describe, expect, it } from 'vitest'
import { InMemoryPaymentLedger } from '../src/payment/ledger'
import { noMethod } from '../src/payment/method'
import type { PaymentContext, PaymentMethod } from '../src/payment/method'
import { createPayments } from '../src/payment/payments'
import { InMemoryPaymentSettingsStore, NO_PAYMENT_SETTINGS } from '../src/payment/settings'
import type { RequestRecord } from '../src/requests/repository'
import { NOW, tenantConfig, wed } from './fixtures'

const invoicing: PaymentMethod = {
  ...noMethod,
  ready: async () => true,
  instructions: async (context) => ({ text: `pay ${context.claim.status}`, attachments: [] }),
  canInvoice: async () => true,
}

function setup(method: PaymentMethod = invoicing) {
  const config = tenantConfig()
  const ledger = new InMemoryPaymentLedger()
  const settings = new InMemoryPaymentSettingsStore()
  const payments = createPayments({ ledger, method, settings })
  const location = config.locations[0]!
  /** A request in Studio Mojo (Zug) in the given state. */
  const context = (changes: Partial<RequestRecord> = {}, id = 'r1'): PaymentContext => ({
    config,
    offer: config.offers[1]!,
    location,
    now: NOW,
    request: {
      id,
      tenantId: config.tenantId,
      studioId: 'mojo',
      locale: 'de',
      status: 'confirmed',
      cancellationFee: false,
      seriesId: null,
      seriesReplacement: false,
      amountRappen: 14_000,
      currency: 'CHF',
      startsAt: wed(10),
      ...changes,
    } as RequestRecord,
  })
  const viaStudio = () =>
    settings.save('tenant-1', { ...NO_PAYMENT_SETTINGS, studiosCollecting: ['mojo'] })
  return { payments, ledger, context, viaStudio }
}

const address = { street: 'Seeweg 3', postalCode: '6300', city: 'Zug', country: 'CH' }

describe('payment part: what is owed', () => {
  it('owes nothing before the confirmation and opens a claim with it', async () => {
    const { payments, context } = setup()
    const open = context({ status: 'requested' })
    await payments.due(open)
    expect(await payments.state(open)).toBe('none')
    expect(await payments.owing('tenant-1')).toEqual([])

    await payments.due(context())
    expect(await payments.state(context())).toBe('open')
    expect(await payments.owing('tenant-1')).toEqual(['r1'])
  })

  it('keeps no claim when the studio charges the customer', async () => {
    const { payments, context, viaStudio, ledger } = setup()
    await viaStudio()
    await payments.due(context())
    expect(await payments.state(context())).toBe('via_studio')
    expect(ledger.claims.size).toBe(0)
    expect(await payments.instructions(context())).toEqual({
      text: 'Die Bezahlung erfolgt direkt über das Studio.',
      attachments: [],
    })
    expect(await payments.markPaid(context())).toBe(false)
    expect(await payments.canInvoice(context())).toBe(false)
  })

  it('marks an open claim as paid, once', async () => {
    const { payments, context } = setup()
    await payments.due(context())
    expect(await payments.markPaid(context())).toBe(true)
    expect(await payments.state(context())).toBe('paid')
    expect(await payments.markPaid(context())).toBe(false)
    expect(await payments.owing('tenant-1')).toEqual([])
    // Nothing more to tell a customer who has paid.
    expect(await payments.instructions(context())).toBeNull()
  })

  it('drops an open claim when nothing is owed any more, but never forgets a payment', async () => {
    const { payments, context } = setup()
    await payments.due(context())
    const cancelled = context({ status: 'cancelled' })
    await payments.waived(cancelled)
    expect(await payments.state(cancelled)).toBe('none')
    expect(await payments.owing('tenant-1')).toEqual([])

    await payments.due(context({}, 'r2'))
    await payments.markPaid(context({}, 'r2'))
    const refundable = context({ status: 'cancelled' }, 'r2')
    await payments.waived(refundable)
    expect(await payments.state(refundable)).toBe('paid')
  })

  it('keeps the claim of an appointment that was cancelled too late', async () => {
    const { payments, context } = setup()
    await payments.due(context())
    const late = context({ status: 'cancelled', cancellationFee: true })
    expect(await payments.state(late)).toBe('open')
    expect(await payments.markPaid(late)).toBe(true)
  })

  it('opens the claim on first sight if the confirmation was never reported', async () => {
    const { payments, context, ledger } = setup()
    expect(ledger.claims.size).toBe(0)
    expect(await payments.state(context())).toBe('open')
    expect(await payments.owing('tenant-1')).toEqual(['r1'])
    // … but never for something that is not owed.
    expect(await payments.state(context({ status: 'cancelled' }, 'r2'))).toBe('none')
    expect(ledger.claims.size).toBe(1)
  })
})

describe('payment part: billing address', () => {
  it('stores a cleaned-up address with the claim and forgets it on request', async () => {
    const { payments, context } = setup()
    await payments.due(context())
    const typed = { street: ' Seeweg 3 ', postalCode: '6300 ', city: ' Zug', country: 'ch' }
    expect(await payments.setBillingAddress(context(), typed)).toBe('ok')
    expect(await payments.billingAddress(context())).toEqual(address)
    expect(await payments.operatorDetails(context(), 'de')).toEqual([
      ['Rechnungsadresse', 'Seeweg 3, 6300 Zug, CH'],
    ])
    expect(await payments.operatorDetails(context(), 'en')).toEqual([
      ['Billing address', 'Seeweg 3, 6300 Zug, CH'],
    ])

    await payments.forget('tenant-1', ['r1', 'unknown'])
    expect(await payments.billingAddress(context())).toBeNull()
    expect(await payments.state(context())).toBe('open')
  })

  it('refuses an incomplete address and requests without an invoice', async () => {
    const { payments, context } = setup()
    await payments.due(context())
    expect(await payments.setBillingAddress(context(), { ...address, city: '' })).toBe('invalid')
    expect(await payments.setBillingAddress(context(), { ...address, country: 'US' })).toBe(
      'invalid',
    )
    const open = context({ status: 'requested' }, 'r2')
    expect(await payments.setBillingAddress(open, address)).toBe('unavailable')

    const without = setup(noMethod)
    await without.payments.due(without.context())
    expect(await without.payments.setBillingAddress(without.context(), address)).toBe('unavailable')
  })
})
