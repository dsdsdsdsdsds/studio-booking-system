import { createHash } from 'node:crypto'
import { DAY } from '@studio-booking/core'
import type { EpochMs, FeedSnapshot, Interval } from '@studio-booking/core'
import { CalendarFetchError, describeCalendarError } from './errors'
import type { CalendarProvider, CalendarSource, CalendarSyncRecorder } from './provider'

export const DEFAULT_CACHE_TTL_MS = 2 * 60_000
/** Booking horizon (6 weeks) plus one day, so that a default query is served from one fetch. */
export const DEFAULT_PREFETCH_DAYS = 43

export interface CachingCalendarProviderOptions {
  /** Provider per source type; a missing entry makes sources of that type unreachable. */
  providers: Partial<Record<CalendarSource['type'], CalendarProvider>>
  now: () => EpochMs
  /** How long a successful fetch is served without asking again. */
  ttlMs?: number
  /** How long to wait after a failed fetch before trying again (default: `ttlMs`). */
  errorRetryMs?: number
  /** Each fetch covers at least this many days from now. */
  prefetchDays?: number
  syncRecorder?: CalendarSyncRecorder
  /** Called for every failed fetch with a message that is safe to log. */
  onError?: (source: CalendarSource, message: string) => void
  /** Called when a source can be read again after one or more failed fetches. */
  onRecovered?: (source: CalendarSource) => void
}

interface Snapshot {
  window: Interval
  events: Interval[]
  fetchedAt: EpochMs
}

interface SourceState {
  /** Last successful fetch; kept (with its original `fetchedAt`) while later fetches fail. */
  good: Snapshot | null
  failedAt: EpochMs | null
  inFlight: { window: Interval; done: Promise<void> } | null
}

/**
 * A source that was edited (another calendar, another meaning of its events) must never be
 * answered from what was read before the change – also not as the «last good state».
 */
function cacheKey(source: CalendarSource): string {
  const settings = JSON.stringify([
    source.type,
    source.externalRef,
    source.semantics,
    source.options ?? null,
  ])
  return `${source.tenantId}:${source.id}:${createHash('sha256').update(settings).digest('hex')}`
}

function covers(window: Interval, range: Interval): boolean {
  return window.start <= range.start && window.end >= range.end
}

/**
 * Dispatches each source to the provider for its type and caches the result for a short time,
 * so that not every slot query loads every feed.
 *
 * If a fetch fails, the last successful state is returned unchanged, with its original
 * `fetchedAt` – the core then treats it as stale after the configured maximum age (1 h), which
 * makes the room count as occupied. `fetchedAt` only ever advances on a successful fetch, and
 * no data is ever made up: without a usable state the feed is reported as unreachable.
 */
export class CachingCalendarProvider implements CalendarProvider {
  private readonly states = new Map<string, SourceState>()
  private readonly ttlMs: number
  private readonly errorRetryMs: number
  private readonly prefetchMs: number

  constructor(private readonly options: CachingCalendarProviderOptions) {
    this.ttlMs = options.ttlMs ?? DEFAULT_CACHE_TTL_MS
    this.errorRetryMs = options.errorRetryMs ?? this.ttlMs
    this.prefetchMs = (options.prefetchDays ?? DEFAULT_PREFETCH_DAYS) * DAY
  }

  async getFeed(source: CalendarSource, range: Interval): Promise<FeedSnapshot> {
    const key = cacheKey(source)
    let state = this.states.get(key)
    if (!state) {
      state = { good: null, failedAt: null, inFlight: null }
      this.states.set(key, state)
    }

    const now = this.options.now()
    const fresh =
      state.good !== null &&
      now - state.good.fetchedAt < this.ttlMs &&
      covers(state.good.window, range)
    const backingOff = state.failedAt !== null && now - state.failedAt < this.errorRetryMs
    if (!fresh && !backingOff) {
      if (!state.inFlight || !covers(state.inFlight.window, range)) {
        const window: Interval = {
          start: Math.min(range.start, now),
          // One day of slack keeps a moving query range inside the window until the TTL expires.
          end: Math.max(range.end + DAY, now + this.prefetchMs),
        }
        const current = state
        const done = this.refresh(source, current, window).finally(() => {
          if (current.inFlight?.done === done) current.inFlight = null
        })
        state.inFlight = { window, done }
      }
      await state.inFlight.done
    }

    const { good } = state
    if (good === null || !covers(good.window, range)) {
      return { ok: false, fetchedAt: good?.fetchedAt ?? null, events: [] }
    }
    return {
      ok: true,
      fetchedAt: good.fetchedAt,
      events: good.events.filter((e) => e.end > range.start && e.start < range.end),
    }
  }

  /** Never rejects: a failure only leaves the previous state in place. */
  private async refresh(
    source: CalendarSource,
    state: SourceState,
    window: Interval,
  ): Promise<void> {
    try {
      const provider = this.options.providers[source.type]
      if (!provider) {
        throw new CalendarFetchError('not_configured', `no access configured for ${source.type}`)
      }
      const feed = await provider.getFeed(source, window)
      if (!feed.ok || feed.fetchedAt === null) {
        throw new CalendarFetchError('network', 'calendar is unreachable')
      }
      const recovered = state.failedAt !== null
      state.good = { window, events: feed.events, fetchedAt: feed.fetchedAt }
      state.failedAt = null
      if (recovered) this.options.onRecovered?.(source)
      await this.record(source, { ok: true, syncedAt: feed.fetchedAt })
    } catch (error) {
      const attemptedAt = this.options.now()
      state.failedAt = attemptedAt
      const message = describeCalendarError(error)
      this.options.onError?.(source, message)
      await this.record(source, { ok: false, attemptedAt, error: message })
    }
  }

  private async record(
    source: CalendarSource,
    result: Parameters<CalendarSyncRecorder['recordSync']>[1],
  ): Promise<void> {
    try {
      await this.options.syncRecorder?.recordSync(source, result)
    } catch {
      // The sync status is informational; failing to store it must not affect the slots.
      this.options.onError?.(source, 'sync status could not be stored')
    }
  }
}
