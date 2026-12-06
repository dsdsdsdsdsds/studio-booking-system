import type { FeedSemantics, FeedSnapshot, Interval } from '@studio-booking/core'

export type CalendarSourceRole = 'room' | 'own_availability' | 'own_blocked'

/** A configured calendar (row of `calendar_sources`). */
export interface CalendarSource {
  id: string
  role: CalendarSourceRole
  type: 'google' | 'ical'
  /** Google calendar ID or iCal URL. */
  externalRef: string
  semantics: FeedSemantics
}

/**
 * Read-only access to calendars. Implementations (Google Calendar API, iCal feeds) follow later.
 *
 * Contract: return the events overlapping `range` together with the time of the last
 * successful fetch. If the calendar cannot be read, return `ok: false` (or throw – the
 * slots service treats both as «unreachable», which makes the room count as occupied).
 * Studio calendars are only ever read, never written.
 */
export interface CalendarProvider {
  getFeed(source: CalendarSource, range: Interval): Promise<FeedSnapshot>
}
