import { DAY, toZonedParts, zonedToUtc } from '@studio-booking/core'
import type { EpochMs, FeedSnapshot, Interval } from '@studio-booking/core'
import type { CalendarProvider, CalendarSource } from './provider'

/** Calendar provider backed by fixed data per calendar source ID – for tests and fixtures. */
export class InMemoryCalendarProvider implements CalendarProvider {
  private readonly feeds = new Map<string, FeedSnapshot>()

  constructor(feeds: Record<string, FeedSnapshot> = {}) {
    for (const [sourceId, feed] of Object.entries(feeds)) this.feeds.set(sourceId, feed)
  }

  set(sourceId: string, feed: FeedSnapshot): this {
    this.feeds.set(sourceId, feed)
    return this
  }

  async getFeed(source: CalendarSource, range: Interval): Promise<FeedSnapshot> {
    const feed = this.feeds.get(source.id)
    if (!feed) return { ok: false, fetchedAt: null, events: [] }
    return {
      ...feed,
      events: feed.events.filter((e) => e.end > range.start && e.start < range.end),
    }
  }
}

/** Placeholder until a real calendar is connected: every feed is unreachable, so no slots. */
export class UnavailableCalendarProvider implements CalendarProvider {
  async getFeed(): Promise<FeedSnapshot> {
    return { ok: false, fetchedAt: null, events: [] }
  }
}

/**
 * Made-up data for local development ONLY: the trainer is available every day 08:00–18:00
 * at every location, rooms have no occupancies, nothing is blocked.
 */
export class DevFixtureCalendarProvider implements CalendarProvider {
  constructor(
    private readonly timezone: string,
    private readonly now: () => EpochMs = () => Date.now(),
  ) {}

  async getFeed(source: CalendarSource, range: Interval): Promise<FeedSnapshot> {
    const events: Interval[] = []
    if (source.role === 'own_availability') {
      for (let t = range.start - DAY; t < range.end; t += DAY) {
        const p = toZonedParts(t, this.timezone)
        const start = zonedToUtc(p.year, p.month, p.day, 8, 0, this.timezone)
        const end = zonedToUtc(p.year, p.month, p.day, 18, 0, this.timezone)
        if (end > range.start && start < range.end) events.push({ start, end })
      }
    }
    return { ok: true, fetchedAt: this.now(), events }
  }
}
