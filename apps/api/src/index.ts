import { serve } from '@hono/node-server'
import { DEFAULT_TIMEZONE } from '@studio-booking/core'
import { createApp } from './app'
import { DevFixtureCalendarProvider, UnavailableCalendarProvider } from './calendar/in-memory'
import { createDb } from './db/client'
import { DrizzleSlotsRepository } from './db/slots-repository'
import { loadEnv } from './env'

const env = loadEnv()
const { db } = createDb(env.DATABASE_URL)

// Google Calendar / iCal providers follow later. Until then: fixture data for development,
// otherwise every feed is unreachable and no slots are offered.
const calendar =
  env.CALENDAR_PROVIDER === 'fixture'
    ? new DevFixtureCalendarProvider(DEFAULT_TIMEZONE)
    : new UnavailableCalendarProvider()
if (env.CALENDAR_PROVIDER === 'fixture') {
  console.warn('CALENDAR_PROVIDER=fixture: serving made-up availability, for development only.')
}

const app = createApp({
  repository: new DrizzleSlotsRepository(db),
  calendar,
  now: () => Date.now(),
  tenantSlug: env.TENANT_SLUG,
  corsOrigins: env.CORS_ORIGINS,
})

serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`API listening on http://localhost:${info.port}`)
})
