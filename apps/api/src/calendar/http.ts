import { CalendarFetchError } from './errors'

/** The subset of `fetch` the calendar providers use; injected so that tests never hit the network. */
export type FetchLike = (
  url: string,
  init?: {
    method?: string
    headers?: Record<string, string>
    body?: string
    signal?: AbortSignal
  },
) => Promise<HttpResponse>

export interface HttpResponse {
  ok: boolean
  status: number
  text(): Promise<string>
}

export const DEFAULT_FETCH_TIMEOUT_MS = 10_000

/**
 * Runs a request and reads the body as text, both within `timeoutMs`. The request is aborted on
 * timeout; the timeout also applies if the injected `fetch` ignores the abort signal.
 * Failures are mapped to `CalendarFetchError` without leaking the URL.
 */
export async function fetchText(
  fetchImpl: FetchLike,
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string },
  timeoutMs: number,
): Promise<{ status: number; ok: boolean; body: string }> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new CalendarFetchError('timeout', `no response within ${timeoutMs} ms`))
    }, timeoutMs)
  })
  const request = (async () => {
    const response = await fetchImpl(url, { ...init, signal: controller.signal })
    return { status: response.status, ok: response.ok, body: await response.text() }
  })()
  // If the timeout wins, the aborted request rejects later; that rejection is expected.
  request.catch(() => undefined)
  try {
    return await Promise.race([request, timeout])
  } catch (error) {
    if (error instanceof CalendarFetchError) throw error
    throw new CalendarFetchError('network', 'request failed')
  } finally {
    clearTimeout(timer)
  }
}
