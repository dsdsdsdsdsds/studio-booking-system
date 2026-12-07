import type { EpochMs, FeedSemantics, FeedSnapshot, Interval } from '@studio-booking/core'

export type CalendarSourceRole = 'room' | 'own_availability' | 'own_blocked'

/** A configured calendar (row of `calendar_sources`). */
export interface CalendarSource {
  id: string
  tenantId: string
  role: CalendarSourceRole
  type: 'google' | 'ical'
  /** Google calendar ID or iCal URL. Treat as a secret: never log it. */
  externalRef: string
  semantics: FeedSemantics
}

/**
 * Read-only access to calendars.
 *
 * Contract: return the events overlapping `range` together with the time of the last
 * successful fetch. If the calendar cannot be read, return `ok: false` (or throw – the
 * slots service treats both as «unreachable», which makes the room count as occupied).
 * Studio calendars are only ever read, never written.
 */
export interface CalendarProvider {
  getFeed(source: CalendarSource, range: Interval): Promise<FeedSnapshot>
}

export type CalendarSyncResult =
  { ok: true; syncedAt: EpochMs } | { ok: false; attemptedAt: EpochMs; error: string }

/** Keeps `last_synced_at` / `last_sync_error` of a calendar source up to date (A8). */
export interface CalendarSyncRecorder {
  recordSync(source: CalendarSource, result: CalendarSyncResult): Promise<void>
}
