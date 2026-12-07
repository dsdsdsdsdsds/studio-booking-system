import type { PayeeConfig } from '../src/payment/qr-bill'
import { QrBillPayment, payeeFromSettings } from '../src/payment/qr-bill-method'
import { InMemoryPaymentLedger } from '../src/payment/ledger'
import { noMethod } from '../src/payment/method'
import type { PaymentMethod } from '../src/payment/method'
import { createPayments } from '../src/payment/payments'
import { InMemoryPaymentSettingsStore } from '../src/payment/settings'
import type { PaymentSettings } from '../src/payment/settings'
import type { EpochMs, FeedSnapshot } from '@studio-booking/core'
import { InMemoryCalendarProvider } from '../src/calendar/in-memory'
import type { MailDeps } from '../src/mail/delivery'
import { InMemoryMailer } from '../src/mail/mailer'
import type { MailSettings } from '../src/mail/templates'
import { InMemoryRequestsRepository } from '../src/requests/in-memory-repository'
import type { RequestsServiceDeps, SubmitRequestInput } from '../src/requests/service'
import { InMemorySlotsRepository } from '../src/slots/in-memory-repository'
import type { TenantConfig } from '../src/slots/repository'
import { NOW, defaultFeeds, tenantConfig, wed } from './fixtures'

export const LINK_SECRET = 'test-secret-test-secret-test-secret-1234'
export const MAIL_SETTINGS: MailSettings = {
  operatorEmail: 'trainerin@example.test',
  publicApiUrl: 'https://api.example.test/',
  bookingPageUrl: 'https://www.example.test/termin',
}

/** Service dependencies whose slots react to stored requests, with a controllable clock. */
export function requestDeps(
  options: {
    config?: TenantConfig
    feeds?: Record<string, FeedSnapshot>
    /** The way of paying behind the payment part; none by default. */
    method?: PaymentMethod
    /** Shortcut: pay by QR-bill to this payee. */
    payee?: PayeeConfig | null
    /** Pay by QR-bill with whatever payee the payment settings hold. */
    qrBill?: boolean
    /** What the payment part has in its own settings to begin with. */
    paymentSettings?: Partial<PaymentSettings>
    /** Studios that charge their customers themselves. */
    studiosCollecting?: string[]
  } = {},
) {
  const config = options.config ?? tenantConfig()
  const clock = { now: NOW as EpochMs }
  const requests = new InMemoryRequestsRepository()
  let counter = 0
  // The payment part with its own storage, as in production but in memory.
  const ledger = new InMemoryPaymentLedger()
  const { payee } = options
  const paymentSettings = new InMemoryPaymentSettingsStore({
    [config.tenantId]: {
      ...(payee
        ? {
            payeeName: payee.name,
            payeeIban: payee.iban,
            payeeStreet: payee.street,
            payeeBuildingNumber: payee.buildingNumber,
            payeePostalCode: payee.postalCode,
            payeeCity: payee.city,
            payeeCountry: payee.country,
            vatNumber: payee.vat?.number ?? null,
            vatRateBasisPoints: payee.vat?.rateBasisPoints ?? null,
          }
        : {}),
      ...options.paymentSettings,
      ...(options.studiosCollecting ? { studiosCollecting: options.studiosCollecting } : {}),
    },
  })
  const payment = createPayments({
    ledger,
    settings: paymentSettings,
    method:
      options.method ??
      (payee || options.qrBill
        ? new QrBillPayment((tenantId) => paymentSettings.get(tenantId).then(payeeFromSettings))
        : noMethod),
  })
  const deps: RequestsServiceDeps = {
    repository: new InMemorySlotsRepository({ default: config }, {}, requests),
    calendar: new InMemoryCalendarProvider(options.feeds ?? defaultFeeds()),
    now: () => clock.now,
    requests,
    generateReference: () => `A-TEST${++counter}`,
    payment,
  }
  const mailer = new InMemoryMailer()
  const mailDeps: MailDeps = {
    ...deps,
    outbox: requests,
    mailer,
    mail: MAIL_SETTINGS,
    linkSecret: LINK_SECRET,
  }
  /** What the payment part has on record for a request: `open`, `paid` or nothing. */
  const claim = (requestId = 'request-1') => ledger.claims.get(`${config.tenantId}:${requestId}`)
  return { deps, requests, clock, config, mailer, mailDeps, ledger, claim, paymentSettings }
}

/** Open requests hold their slot (optional rule). */
export function holdingConfig(): TenantConfig {
  const config = tenantConfig()
  config.settings = { ...config.settings, pendingRequestsBlock: true }
  return config
}

/** Einzelstunde in Zug on Wednesday at 10:00 by Anna. */
export function anna(overrides: Partial<SubmitRequestInput> = {}): SubmitRequestInput {
  return {
    tenantSlug: 'default',
    location: 'zug',
    offer: 'einzelstunde',
    start: wed(10),
    name: 'Anna Muster',
    email: 'anna@example.test',
    phone: '+41 79 000 00 00',
    locale: 'de',
    ...overrides,
  }
}
