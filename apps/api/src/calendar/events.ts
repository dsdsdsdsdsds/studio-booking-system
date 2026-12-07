import type { EpochMs, FeedSemantics, Interval } from '@studio-booking/core'
import type { CalendarSource } from './provider'

/** One concrete event (series already expanded) as read from a calendar, before any policy. */
export interface CalendarEvent {
  start: EpochMs
  end: EpochMs
  allDay: boolean
  /** Marked as «free» (`TRANSP:TRANSPARENT` / `transparency: transparent`). */
  transparent: boolean
  /** The owner of the calendar declined the invitation (only known for Google calendars). */
  declined: boolean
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
 * Decides which events count, shared by all providers. By default every doubtful case is
 * resolved towards fewer slots (safety principle; see docs/offene-fragen.md):
 *
 * - Cancelled events never count.
 * - Where events take time away (`busy`), everything else counts: all-day events block the
 *   whole day; tentative events, events marked as «free» and declined invitations block too.
 * - Where events offer time (`free`), all-day, tentative, «free»-marked and declined events
 *   are ignored.
 *
 * Each of these four kinds can be switched per calendar with `source.options`; an event that is
 * of several kinds (e.g. all-day and «free») counts only if all of them count.
 *
 * Returns the intervals overlapping `range`, sorted by start.
 */
export function selectIntervals(
  source: Pick<CalendarSource, 'role' | 'semantics' | 'options'>,
  events: readonly CalendarEvent[],
  range: Interval,
): Interval[] {
  const byDefault = sourceMeaning(source) === 'busy'
  const { options } = source
  const counts = (isOfKind: boolean, option: boolean | null | undefined) =>
    !isOfKind || (option ?? byDefault)
  return events
    .filter((event) => {
      if (event.status === 'cancelled' || event.end <= event.start) return false
      if (
        !counts(event.allDay, options?.allDay) ||
        !counts(event.transparent, options?.freeMarked) ||
        !counts(event.status === 'tentative', options?.tentative) ||
        !counts(event.declined, options?.declined)
      ) {
        return false
      }
      return event.end > range.start && event.start < range.end
    })
    .map((event) => ({ start: event.start, end: event.end }))
    .sort((a, b) => a.start - b.start || a.end - b.end)
}
