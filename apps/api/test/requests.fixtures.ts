import type { PayeeConfig } from '../src/payment/qr-bill'
import { QrBillPayment } from '../src/payment/qr-bill-method'
import { noPayment } from '../src/payment/method'
import type { PaymentMethod } from '../src/payment/method'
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
    payment?: PaymentMethod
    /** Shortcut: pay by QR-bill to this payee. */
    payee?: PayeeConfig | null
  } = {},
) {
  const config = options.config ?? tenantConfig()
  const clock = { now: NOW as EpochMs }
  const requests = new InMemoryRequestsRepository()
  let counter = 0
  const deps: RequestsServiceDeps = {
    repository: new InMemorySlotsRepository({ default: config }, {}, requests),
    calendar: new InMemoryCalendarProvider(options.feeds ?? defaultFeeds()),
    now: () => clock.now,
    requests,
    generateReference: () => `A-TEST${++counter}`,
    payment:
      options.payment ??
      (options.payee ? new QrBillPayment(async () => options.payee ?? null) : noPayment),
  }
  const mailer = new InMemoryMailer()
  const mailDeps: MailDeps = {
    ...deps,
    outbox: requests,
    mailer,
    mail: MAIL_SETTINGS,
    linkSecret: LINK_SECRET,
  }
  return { deps, requests, clock, config, mailer, mailDeps }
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
