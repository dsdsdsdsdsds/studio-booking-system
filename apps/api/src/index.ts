import { serve } from '@hono/node-server'
import { DEFAULT_TIMEZONE } from '@studio-booking/core'
import { createApp } from './app'
import { createCalendarProvider } from './calendar/factory'
import { DrizzleCalendarSyncRepository } from './db/calendar-sync-repository'
import { createDb } from './db/client'
import { DrizzleSlotsRepository } from './db/slots-repository'
import { loadEnv } from './env'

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

const app = createApp({
  repository: new DrizzleSlotsRepository(db),
  calendar,
  now,
  tenantSlug: env.TENANT_SLUG,
  corsOrigins: env.CORS_ORIGINS,
})

serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`API listening on http://localhost:${info.port}`)
})
