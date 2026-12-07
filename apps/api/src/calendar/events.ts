import type { EpochMs, FeedSemantics, Interval } from '@studio-booking/core'
import type { CalendarSource } from './provider'

/** One concrete event (series already expanded) as read from a calendar, before any policy. */
export interface CalendarEvent {
  start: EpochMs
  end: EpochMs
  allDay: boolean
  /** Marked as «free» (`TRANSP:TRANSPARENT` / `transparency: transparent`). */
  transparent: boolean
  status: 'confirmed' | 'tentative' | 'cancelled'
}

/**
 * What the events of a source mean for the slot calculation: `busy` = time is taken away
 * (room occupancy, own «blocked» calendar), `free` = time is offered (release windows of a room,
 * own «available» calendar).
 */
export function sourceMeaning(source: Pick<CalendarSource, 'role' | 'semantics'>): FeedSemantics {
  if (source.role === 'room') return source.semantics
  return source.role === 'own_blocked' ? 'busy' : 'free'
}

/**
 * Decides which events count, shared by all providers. Every doubtful case is resolved towards
 * fewer slots (safety principle; assumptions are listed in docs/offene-fragen.md):
 *
 * - Cancelled events never count.
 * - Where events take time away (`busy`), everything else counts: all-day events block the
 *   whole day, tentative events block, and so do events marked as «free».
 * - Where events offer time (`free`), all-day, tentative and «free»-marked events are ignored.
 *
 * Returns the intervals overlapping `range`, sorted by start.
 */
export function selectIntervals(
  source: Pick<CalendarSource, 'role' | 'semantics'>,
  events: readonly CalendarEvent[],
  range: Interval,
): Interval[] {
  const offersTime = sourceMeaning(source) === 'free'
  return events
    .filter((event) => {
      if (event.status === 'cancelled' || event.end <= event.start) return false
      if (offersTime && (event.allDay || event.transparent || event.status === 'tentative')) {
        return false
      }
      return event.end > range.start && event.start < range.end
    })
    .map((event) => ({ start: event.start, end: event.end }))
    .sort((a, b) => a.start - b.start || a.end - b.end)
}
