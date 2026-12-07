import type { EpochMs } from '@studio-booking/core'
import { CachingCalendarProvider } from './caching'
import { GoogleCalendarProvider } from './google'
import { ServiceAccountTokenSource } from './google-auth'
import type { FetchLike } from './http'
import { IcalCalendarProvider } from './ical'
import { DevFixtureCalendarProvider, UnavailableCalendarProvider } from './in-memory'
import type { CalendarProvider, CalendarSource, CalendarSyncRecorder } from './provider'

export interface CalendarConfig {
  mode: 'none' | 'fixture' | 'live'
  googleServiceAccountEmail?: string | undefined
  googleServiceAccountPrivateKey?: string | undefined
  cacheTtlSeconds: number
  fetchTimeoutMs: number
}

export interface CalendarProviderDeps {
  fetch: FetchLike
  now: () => EpochMs
  /** Zone for all-day dates and floating times. */
  timezone: string
  syncRecorder?: CalendarSyncRecorder
  warn: (message: string) => void
}

/**
 * Builds the calendar provider for the configured mode.
 *
 * `live` never fails at start-up: without (usable) Google credentials, Google sources simply
 * count as unreachable – no slots for the rooms and calendars behind them – and a warning is
 * logged. Anything but `fixture` and `live` is the safe default: every calendar is unreachable.
 */
export function createCalendarProvider(
  config: CalendarConfig,
  deps: CalendarProviderDeps,
): CalendarProvider {
  if (config.mode === 'fixture') {
    deps.warn('CALENDAR_PROVIDER=fixture: serving made-up availability, for development only.')
    return new DevFixtureCalendarProvider(deps.timezone, deps.now)
  }
  if (config.mode !== 'live') return new UnavailableCalendarProvider()

  const { fetch, now, timezone } = deps
  const timeoutMs = config.fetchTimeoutMs
  const providers: { google?: CalendarProvider; ical: CalendarProvider } = {
    ical: new IcalCalendarProvider({ fetch, now, timezone, timeoutMs }),
  }

  const clientEmail = config.googleServiceAccountEmail
  const privateKey = config.googleServiceAccountPrivateKey
  if (!clientEmail || !privateKey) {
    deps.warn(
      'CALENDAR_PROVIDER=live without GOOGLE_SERVICE_ACCOUNT_EMAIL / ' +
        'GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: Google calendars count as unreachable (no slots).',
    )
  } else {
    try {
      const auth = new ServiceAccountTokenSource({ clientEmail, privateKey, fetch, now, timeoutMs })
      providers.google = new GoogleCalendarProvider({ fetch, now, auth, timezone, timeoutMs })
    } catch {
      // Deliberately without the underlying error: it could quote parts of the key.
      deps.warn(
        'GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY is not a valid PEM private key: ' +
          'Google calendars count as unreachable (no slots).',
      )
    }
  }

  // A failing source is retried every few minutes; log each distinct problem only once.
  const reported = new Map<string, string>()
  const label = (source: CalendarSource) =>
    `Calendar source ${source.id} (${source.type}, ${source.role})`

  return new CachingCalendarProvider({
    providers,
    now,
    ttlMs: config.cacheTtlSeconds * 1000,
    ...(deps.syncRecorder ? { syncRecorder: deps.syncRecorder } : {}),
    onError: (source, message) => {
      if (reported.get(source.id) === message) return
      reported.set(source.id, message)
      deps.warn(`${label(source)}: ${message}`)
    },
    onRecovered: (source) => {
      if (reported.delete(source.id)) deps.warn(`${label(source)}: readable again`)
    },
  })
}
