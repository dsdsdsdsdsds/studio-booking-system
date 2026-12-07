import { randomBytes } from 'node:crypto'
import { serve } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { DEFAULT_TIMEZONE } from '@studio-booking/core'
import { createApp } from './app'
import { createCalendarProvider } from './calendar/factory'
import { DrizzleCalendarSyncRepository } from './db/calendar-sync-repository'
import { DrizzleAdminRepository } from './db/admin-repository'
import { DrizzlePaymentLedger } from './db/payment-ledger'
import { DrizzleCatalogRepository } from './db/catalog-repository'
import {
  alertGivenUpMail,
  alertMissingPayment,
  checkCalendarHealth,
} from './alerts/operator-alerts'
import { createPayments } from './payment/payments'
import { QrBillPayment, payeeFromSettings } from './payment/qr-bill-method'
import { createDb } from './db/client'
import { DrizzleMailOutbox } from './db/mail-outbox'
import { DrizzlePaymentSettingsStore } from './db/payment-settings'
import { DrizzleRequestsRepository } from './db/requests-repository'
import { DrizzleSlotsRepository } from './db/slots-repository'
import { loadEnv } from './env'
import { createMailPump } from './mail/delivery'
import { LogMailer } from './mail/mailer'
import { SmtpMailer } from './mail/smtp'
import { generateReference } from './requests/reference'
import { applyRetention, expireRequests, remindOfExpiringRequests } from './requests/service'

const env = loadEnv()
const { db } = createDb(env.DATABASE_URL)
const now = () => Date.now()

const calendar = createCalendarProvider(
  {
    mode: env.CALENDAR_PROVIDER,
    googleServiceAccountEmail: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    googleServiceAccountPrivateKey: env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY,
    cacheTtlSeconds: env.CALENDAR_CACHE_TTL_SECONDS,
    fetchTimeoutMs: env.CALENDAR_FETCH_TIMEOUT_MS,
  },
  {
    fetch: (url, init) => fetch(url, init),
    now,
    timezone: DEFAULT_TIMEZONE,
    syncRecorder: new DrizzleCalendarSyncRepository(db),
    warn: (message) => console.warn(message),
  },
)

const admin = new DrizzleAdminRepository(db)
// The payment part: its own storage of what is owed and paid, and the way of paying. The
// booking part only knows the `Payments` interface; to pay another way, put another
// `PaymentMethod` here.
const paymentSettings = new DrizzlePaymentSettingsStore(db)
const payment = createPayments({
  ledger: new DrizzlePaymentLedger(db),
  method: new QrBillPayment((tenantId) => paymentSettings.get(tenantId).then(payeeFromSettings)),
  settings: paymentSettings,
})

const services = {
  payment,
  repository: new DrizzleSlotsRepository(db),
  requests: new DrizzleRequestsRepository(db),
  calendar,
  now,
  generateReference,
}

if (env.MAIL_TRANSPORT !== 'smtp') {
  console.warn('MAIL_TRANSPORT=log: e-mails are only printed here, nobody is notified.')
}
if (!env.LINK_SIGNING_SECRET) {
  console.warn('LINK_SIGNING_SECRET is not set: links in e-mails stop working after a restart.')
}
const mail = {
  operatorEmail: env.OPERATOR_EMAIL ?? 'operator@localhost',
  publicApiUrl: env.PUBLIC_API_URL ?? `http://localhost:${env.PORT}`,
  bookingPageUrl: env.BOOKING_PAGE_URL,
}
const linkSecret = env.LINK_SIGNING_SECRET ?? randomBytes(32).toString('hex')
const mailer =
  env.MAIL_TRANSPORT === 'smtp' && env.SMTP_URL && env.MAIL_FROM
    ? new SmtpMailer({ url: env.SMTP_URL, from: env.MAIL_FROM })
    : new LogMailer((line) => console.log(line))
// Failures the operator would otherwise not notice are reported to her by e-mail.
const alerts = { ...services, admin, mailer, mail, linkSecret }
const mailPump = createMailPump(
  {
    ...services,
    outbox: new DrizzleMailOutbox(db),
    mailer,
    mail,
    linkSecret,
    onPaymentFailure: (reference) => {
      console.warn(
        `Payment details for request ${reference} could not be created (check the payment settings).`,
      )
      void alertMissingPayment(alerts, env.TENANT_SLUG, reference)
    },
  },
  env.TENANT_SLUG,
  (result) => {
    // Counts only: never addresses or texts.
    if (result === 'error') console.error('E-mail delivery run failed.')
    else if (result.retrying + result.dropped > 0) {
      void alertGivenUpMail(alerts, env.TENANT_SLUG, result.givenUp)
      console.warn(
        `E-mail delivery: ${result.sent} sent, ${result.retrying} to retry, ${result.dropped} given up.`,
      )
    }
  },
)
// Retries and anything a kick missed.
setInterval(() => mailPump.kick(), 60_000).unref()

const clientIpHeader = env.CLIENT_IP_HEADER?.toLowerCase()
const app = createApp({
  ...services,
  mail,
  linkSecret,
  onMailQueued: () => mailPump.kick(),
  admin: { repository: admin, catalog: new DrizzleCatalogRepository(db), paymentSettings, mailer },
  tenantSlug: env.TENANT_SLUG,
  corsOrigins: env.CORS_ORIGINS,
  clientKey: (c) => {
    // Behind a proxy the first entry of the forwarded header is the client.
    const forwarded = clientIpHeader ? c.req.header(clientIpHeader)?.split(',')[0]?.trim() : ''
    return forwarded || getConnInfo(c).remote.address || 'unknown'
  },
})

// Unanswered requests expire after the answer deadline (Pflichtenheft, section 6).
const EXPIRY_CHECK_MS = 5 * 60_000
setInterval(() => {
  expireRequests(services, env.TENANT_SLUG).then(
    (expired) => {
      if (expired.length > 0) {
        console.log(`Expired ${expired.length} unanswered request(s).`)
        mailPump.kick()
      }
    },
    () => console.error('Could not expire unanswered requests.'),
  )
  // Calendars that cannot be read are reported once; only meaningful with real calendars.
  if (env.CALENDAR_PROVIDER === 'live') {
    checkCalendarHealth(alerts, env.TENANT_SLUG).then(
      ({ alerted }) => {
        if (alerted > 0) console.warn(`Reported ${alerted} unreadable calendar(s) to the operator.`)
      },
      () => console.error('Could not check the calendars.'),
    )
  }
  // The operator is reminded of requests that expire soon (A6).
  remindOfExpiringRequests(services, env.TENANT_SLUG).then(
    (reminded) => {
      if (reminded.length > 0) mailPump.kick()
    },
    () => console.error('Could not remind of expiring requests.'),
  )
  // Personal data that is no longer needed is removed (counts only, never the data, are logged).
  applyRetention(services, env.TENANT_SLUG).then(
    ({ appointments, anonymized }) => {
      if (appointments + anonymized > 0) {
        console.log(
          `Retention: reduced ${appointments} past appointment(s), anonymised ${anonymized} request(s).`,
        )
      }
    },
    () => console.error('Could not apply the retention rules.'),
  )
}, EXPIRY_CHECK_MS).unref()

serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`API listening on http://localhost:${info.port}`)
})
