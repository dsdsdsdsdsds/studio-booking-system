import { DEFAULT_SETTINGS, zonedToUtc } from '@studio-booking/core'
import type {
  Commitment,
  EpochMs,
  FeedSnapshot,
  Interval,
  OpeningHours,
} from '@studio-booking/core'
import { InMemoryCalendarProvider } from '../src/calendar/in-memory'
import type { CalendarSource } from '../src/calendar/provider'
import { InMemorySlotsRepository } from '../src/slots/in-memory-repository'
import type { TenantConfig } from '../src/slots/repository'
import type { SlotsServiceDeps } from '../src/slots/service'

export const TZ = 'Europe/Zurich'

export function zh(year: number, month: number, day: number, hour = 0, minute = 0): EpochMs {
  return zonedToUtc(year, month, day, hour, minute, TZ)
}

/** Monday, 7 December 2026, 08:00. */
export const NOW = zh(2026, 12, 7, 8)

export function iv(start: EpochMs, end: EpochMs): Interval {
  return { start, end }
}

export function fresh(events: Interval[] = []): FeedSnapshot {
  return { ok: true, fetchedAt: NOW, events }
}

const source = (
  id: string,
  role: CalendarSource['role'],
  semantics: CalendarSource['semantics'] = 'busy',
): CalendarSource => ({
  id,
  tenantId: 'tenant-1',
  role,
  type: 'google',
  externalRef: `${id}@example.test`,
  semantics,
})

const openingHours: OpeningHours[] = ([1, 2, 3, 4, 5, 6, 7] as const).map((weekday) => ({
  weekday,
  from: '08:00',
  to: '20:00',
}))

export function tenantConfig(): TenantConfig {
  return {
    tenantId: 'tenant-1',
    tenantName: 'Pilates Beispiel',
    timezone: TZ,
    settings: DEFAULT_SETTINGS,
    requestExpiryHours: 24,
    retentionDays: 60,
    freeCancellationHours: 24,
    expiryReminderHours: 4,
    // The existing tests read German texts; English (the default) is covered separately.
    operatorLocale: 'de',
    privacyUrl: 'https://www.example.test/datenschutz',
    termsUrl: null,
    payee: null,
    offers: [
      {
        id: 'o1',
        slug: 'assessment',
        name: 'Assessment',
        nameI18n: {},
        durationMinutes: 90,
        priceRappen: 18_000,
        currency: 'CHF',
        bookable: true,
      },
      {
        id: 'o2',
        slug: 'einzelstunde',
        name: 'Einzelstunde',
        nameI18n: { en: 'Private session' },
        durationMinutes: 60,
        priceRappen: 14_000,
        currency: 'CHF',
        bookable: true,
      },
      {
        id: 'o3',
        slug: 'trainingsgruppe',
        name: 'Trainingsgruppe',
        nameI18n: {},
        durationMinutes: 60,
        priceRappen: 4_000,
        currency: 'CHF',
        bookable: false,
      },
    ],
    locations: [
      {
        id: 'loc-zug',
        slug: 'zug',
        name: 'Zug',
        timezone: TZ,
        status: 'active',
        availabilitySources: [source('avail-zug', 'own_availability')],
        studios: [
          {
            id: 'mojo',
            name: 'Studio Mojo',
            address: 'Musterstrasse 1, 6300 Zug',
            bookingPortalUrl: 'https://portal.example.test/mojo',
            bookingSystem: 'ptminder',
            priority: 1,
            areaDescription: '5 Gehminuten vom Bahnhof Zug',
            areaDescriptionI18n: { en: '5 minutes on foot from Zug station' },
            openingHours,
            paymentRoute: 'direct',
            rooms: [
              {
                id: 'mojo-1',
                name: 'Raum 1',
                priority: 1,
                calendarSource: source('feed-mojo-1', 'room'),
              },
              {
                id: 'mojo-2',
                name: 'Raum 2',
                priority: 2,
                calendarSource: source('feed-mojo-2', 'room'),
              },
            ],
          },
        ],
      },
      {
        id: 'loc-zuerich',
        slug: 'zuerich',
        name: 'Zürich',
        timezone: TZ,
        status: 'active',
        availabilitySources: [source('avail-zuerich', 'own_availability')],
        studios: [
          {
            id: 'xoxo',
            name: 'Studio xoxo',
            address: null,
            bookingPortalUrl: null,
            bookingSystem: 'kenko',
            priority: 1,
            areaDescription: null,
            areaDescriptionI18n: {},
            openingHours,
            paymentRoute: 'direct',
            rooms: [
              {
                id: 'xoxo-1',
                name: 'Raum 1',
                priority: 1,
                calendarSource: source('feed-xoxo-1', 'room'),
              },
            ],
          },
        ],
      },
      {
        id: 'loc-bern',
        slug: 'bern',
        name: 'Bern',
        timezone: TZ,
        status: 'in_preparation',
        availabilitySources: [],
        studios: [],
      },
    ],
    blockedSources: [source('blocked', 'own_blocked')],
  }
}

/** Wednesday, 9 December 2026. */
export const wed = (hour: number, minute = 0) => zh(2026, 12, 9, hour, minute)

/**
 * Default scenario: available Wednesday 09:00–12:00 in Zug and 14:00–17:00 in Zürich,
 * all rooms without occupancies, nothing blocked.
 */
export function defaultFeeds(): Record<string, FeedSnapshot> {
  return {
    'avail-zug': fresh([iv(wed(9), wed(12))]),
    'avail-zuerich': fresh([iv(wed(14), wed(17))]),
    'feed-mojo-1': fresh(),
    'feed-mojo-2': fresh(),
    'feed-xoxo-1': fresh(),
    blocked: fresh(),
  }
}

export function deps(
  options: {
    feeds?: Record<string, FeedSnapshot>
    commitments?: Commitment[]
    config?: TenantConfig
    now?: EpochMs
  } = {},
): SlotsServiceDeps {
  const config = options.config ?? tenantConfig()
  return {
    repository: new InMemorySlotsRepository(
      { default: config },
      { [config.tenantId]: options.commitments ?? [] },
    ),
    calendar: new InMemoryCalendarProvider(options.feeds ?? defaultFeeds()),
    now: () => options.now ?? NOW,
  }
}
