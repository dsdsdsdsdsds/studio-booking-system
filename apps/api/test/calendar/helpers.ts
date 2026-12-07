import { toZonedParts } from '@studio-booking/core'
import { readFileSync } from 'node:fs'
import type { FetchLike, HttpResponse } from '../../src/calendar/http'
import type { CalendarSource } from '../../src/calendar/provider'

/** Reads a recorded/hand-written feed from `test/calendar/feeds`. */
export function fixture(path: string): string {
  return readFileSync(new URL(`./feeds/${path}`, import.meta.url), 'utf8')
}

export function response(status: number, body = ''): HttpResponse {
  return { ok: status >= 200 && status < 300, status, text: async () => body }
}

export interface RecordedCall {
  url: string
  method: string
  headers: Record<string, string>
  body: string | undefined
}

/** Fake HTTP client: no test ever touches the network. */
export function fakeFetch(handler: (call: RecordedCall) => HttpResponse | Promise<HttpResponse>): {
  fetch: FetchLike
  calls: RecordedCall[]
} {
  const calls: RecordedCall[] = []
  return {
    calls,
    fetch: async (url, init) => {
      const call = {
        url,
        method: init?.method ?? 'GET',
        headers: init?.headers ?? {},
        body: init?.body,
      }
      calls.push(call)
      return handler(call)
    },
  }
}

/** A request that never completes; it only rejects when it is aborted. */
export const hangingFetch: FetchLike = (_url, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
  })

export function source(overrides: Partial<CalendarSource> = {}): CalendarSource {
  return {
    id: 'source-1',
    tenantId: 'tenant-1',
    role: 'room',
    type: 'ical',
    externalRef: 'https://calendar.example.test/feed.ics',
    semantics: 'busy',
    ...overrides,
  }
}

export async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('expected the promise to reject')
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** `2026-12-09 09:00–10:00` in Europe/Zurich wall-clock time, for readable expectations. */
export function local(interval: { start: number; end: number }): string {
  const format = (instant: number) => {
    const p = toZonedParts(instant, 'Europe/Zurich')
    return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`
  }
  const [start, end] = [format(interval.start), format(interval.end)]
  return start.slice(0, 10) === end.slice(0, 10) ? `${start}–${end.slice(11)}` : `${start} – ${end}`
}
