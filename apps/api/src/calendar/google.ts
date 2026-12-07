import { zonedToUtc } from '@studio-booking/core'
import type { EpochMs, FeedSnapshot, Interval } from '@studio-booking/core'
import { z } from 'zod'
import { CalendarFetchError } from './errors'
import { selectIntervals } from './events'
import type { CalendarEvent } from './events'
import type { AccessTokenSource } from './google-auth'
import { DEFAULT_FETCH_TIMEOUT_MS, fetchText } from './http'
import type { FetchLike } from './http'
import type { CalendarProvider, CalendarSource } from './provider'

export const GOOGLE_CALENDAR_API = 'https://www.googleapis.com/calendar/v3'

const PAGE_SIZE = 2500
/** More pages than this for one calendar and window is treated as an error, not truncated. */
const MAX_PAGES = 20

const eventTime = z.object({ date: z.string().optional(), dateTime: z.string().optional() })
const eventsPage = z.object({
  nextPageToken: z.string().optional(),
  items: z
    .array(
      z.object({
        status: z.string().optional(),
        transparency: z.string().optional(),
        eventType: z.string().optional(),
        start: eventTime.optional(),
        end: eventTime.optional(),
        attendees: z
          .array(z.object({ self: z.boolean().optional(), responseStatus: z.string().optional() }))
          .optional(),
      }),
    )
    .default([]),
})
type GoogleEvent = z.infer<typeof eventsPage>['items'][number]

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/

function parseError(message: string): CalendarFetchError {
  return new CalendarFetchError('parse', message)
}

function toInstant(time: z.infer<typeof eventTime> | undefined, timezone: string): EpochMs {
  if (time?.dateTime !== undefined) {
    // RFC 3339 with offset, as returned by the API.
    const instant = Date.parse(time.dateTime)
    if (!Number.isNaN(instant)) return instant
  } else if (time?.date !== undefined) {
    const match = DATE.exec(time.date)
    if (match) {
      return zonedToUtc(Number(match[1]), Number(match[2]), Number(match[3]), 0, 0, timezone)
    }
  }
  throw parseError('event without a usable start or end')
}

function toCalendarEvent(event: GoogleEvent, timezone: string): CalendarEvent | null {
  // Cancelled instances may come without times; they never count anyway.
  if (event.status === 'cancelled') return null
  // A working location («office», «home») says where someone is, not that time is taken.
  if (event.eventType === 'workingLocation') return null
  return {
    start: toInstant(event.start, timezone),
    end: toInstant(event.end, timezone),
    allDay: event.start?.date !== undefined,
    transparent: event.transparency === 'transparent',
    declined: (event.attendees ?? []).some((a) => a.self && a.responseStatus === 'declined'),
    status: event.status === 'tentative' ? 'tentative' : 'confirmed',
  }
}

export interface GoogleCalendarProviderOptions {
  fetch: FetchLike
  now: () => EpochMs
  auth: AccessTokenSource
  /** Zone in which all-day dates are read. */
  timezone: string
  timeoutMs?: number
}

/**
 * Reads Google calendars (`type = google`, `externalRef` = calendar ID) through `events.list`
 * with a read-only token. Series are expanded by Google (`singleEvents=true`).
 * Throws `CalendarFetchError` on any failure; caching and the fallback to the last good state
 * are the job of `CachingCalendarProvider`.
 */
export class GoogleCalendarProvider implements CalendarProvider {
  constructor(private readonly options: GoogleCalendarProviderOptions) {}

  async getFeed(source: CalendarSource, range: Interval): Promise<FeedSnapshot> {
    const { timezone } = this.options
    const timeoutMs = this.options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS
    const calendarId = source.externalRef.trim()
    if (calendarId === '') throw new CalendarFetchError('invalid_source', 'calendar ID is empty')

    // Taken before the first request: the data is at least as old as this.
    const fetchedAt = this.options.now()
    const token = await this.options.auth.getAccessToken()
    const events: CalendarEvent[] = []
    let pageToken: string | undefined
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES) throw parseError('calendar returns too many pages')
      const params = new URLSearchParams({
        singleEvents: 'true',
        showDeleted: 'false',
        timeMin: new Date(range.start).toISOString(),
        timeMax: new Date(range.end).toISOString(),
        maxResults: String(PAGE_SIZE),
        fields:
          'nextPageToken,items(status,transparency,eventType,start,end,attendees(self,responseStatus))',
      })
      if (pageToken !== undefined) params.set('pageToken', pageToken)
      const response = await fetchText(
        this.options.fetch,
        `${GOOGLE_CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events?${params}`,
        { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } },
        timeoutMs,
      )
      if (response.status === 401) {
        this.options.auth.invalidate()
        throw new CalendarFetchError('auth', 'HTTP 401 (access token rejected)', 401)
      }
      if (!response.ok) {
        const hint =
          response.status === 403
            ? ' (calendar API disabled or no access)'
            : response.status === 404
              ? ' (calendar not found or not shared with the service account)'
              : ''
        throw new CalendarFetchError('http', `HTTP ${response.status}${hint}`, response.status)
      }
      let parsed: z.infer<typeof eventsPage>
      try {
        parsed = eventsPage.parse(JSON.parse(response.body))
      } catch {
        throw parseError('unexpected response from the calendar API')
      }
      for (const item of parsed.items) {
        const event = toCalendarEvent(item, timezone)
        if (event) events.push(event)
      }
      pageToken = parsed.nextPageToken
      if (pageToken === undefined) break
    }
    return { ok: true, fetchedAt, events: selectIntervals(source, events, range) }
  }
}
