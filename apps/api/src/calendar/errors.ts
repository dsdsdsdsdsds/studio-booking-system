export type CalendarFetchErrorKind =
  'not_configured' | 'invalid_source' | 'auth' | 'http' | 'timeout' | 'network' | 'parse'

/**
 * A calendar could not be read. The message is stored in `last_sync_error` and logged, so it
 * must never contain the feed URL, the calendar ID or credentials.
 */
export class CalendarFetchError extends Error {
  constructor(
    readonly kind: CalendarFetchErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'CalendarFetchError'
  }
}

/** Short description that is safe to store and log (no URLs, IDs or secrets). */
export function describeCalendarError(error: unknown): string {
  if (error instanceof CalendarFetchError) return `${error.kind}: ${error.message}`
  return 'unexpected: calendar read failed'
}
