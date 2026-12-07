import type { EpochMs, FeedSnapshot } from '@studio-booking/core'
import { InMemoryCalendarProvider } from '../src/calendar/in-memory'
import { InMemoryRequestsRepository } from '../src/requests/in-memory-repository'
import type { RequestsServiceDeps, SubmitRequestInput } from '../src/requests/service'
import { InMemorySlotsRepository } from '../src/slots/in-memory-repository'
import type { TenantConfig } from '../src/slots/repository'
import { NOW, defaultFeeds, tenantConfig, wed } from './fixtures'

/** Service dependencies whose slots react to stored requests, with a controllable clock. */
export function requestDeps(
  options: { config?: TenantConfig; feeds?: Record<string, FeedSnapshot> } = {},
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
  }
  return { deps, requests, clock, config }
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
    ...overrides,
  }
}
