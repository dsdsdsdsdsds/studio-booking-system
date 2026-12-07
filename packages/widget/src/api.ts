import type { Locale } from './messages'

/** Types and client for the booking API. Mirrors `apps/api` (`/v1/config`, `/v1/slots`, `/v1/requests`). */

export interface Offer {
  slug: string
  name: string
  durationMinutes: number
  priceRappen: number
  currency: string
}

export interface Location {
  slug: string
  name: string
}

export interface PublicConfig {
  timezone: string
  locations: Location[]
  offers: Offer[]
  /** A request is answered within this many hours. */
  answerWithinHours: number
  /** `false` = a request does not reserve its time until it is confirmed. */
  requestsHoldSlot: boolean
  /** Links for the consent, as set by the operator; `null` = not set. */
  privacyUrl: string | null
  termsUrl: string | null
}

export interface Slot {
  /** ISO 8601 in UTC; sent back unchanged when requesting the slot. */
  start: string
  end: string
  /** Wall-clock start at the location, `YYYY-MM-DDTHH:MM`. */
  localStart: string
  /** Location slug. */
  location: string
  /** Approximate location of the studio (never the address). */
  area: string | null
}

export interface RequestInput {
  location: string
  offer: string
  start: string
  name: string
  email: string
  phone: string
  message: string
  /** Honeypot: stays empty for humans. */
  website: string
  /** Language of the form; the customer's e-mails are written in it. */
  locale: Locale
}

export interface Receipt {
  reference: string
  start: string
  end: string
  localStart: string
  location: Location
  offer: Offer
  /** ISO 8601 in UTC. */
  answerBy: string | null
}

export type SubmitResult =
  | { ok: true; receipt: Receipt }
  /** The honeypot was filled in: the API answers like a success without a reference. */
  | { ok: true; receipt: null }
  | {
      ok: false
      reason: 'slot_unavailable' | 'invalid' | 'rate_limited' | 'failed'
      /** For `invalid`: the field the API complained about. */
      field: string | null
    }

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

export interface BookingApi {
  /** Translated texts (offer names, approximate locations) come in the given language. */
  getConfig(locale: Locale): Promise<PublicConfig>
  getSlots(query: { locations: string[]; offer: string; locale: Locale }): Promise<Slot[]>
  submitRequest(input: RequestInput): Promise<SubmitResult>
}

export function createApi(
  baseUrl: string,
  fetchImpl: FetchLike = (url, init) => fetch(url, init),
): BookingApi {
  const base = baseUrl.replace(/\/+$/, '')

  async function getJson<T>(path: string): Promise<T> {
    const response = await fetchImpl(`${base}${path}`)
    if (!response.ok) throw new Error(`Request failed with status ${response.status}`)
    return (await response.json()) as T
  }

  return {
    getConfig: (locale) => getJson<PublicConfig>(`/v1/config?locale=${locale}`),

    async getSlots({ locations, offer, locale }) {
      const query = new URLSearchParams({ locations: locations.join(','), offer, locale })
      return (await getJson<{ slots: Slot[] }>(`/v1/slots?${query}`)).slots
    },

    async submitRequest(input) {
      let response: Awaited<ReturnType<FetchLike>>
      try {
        response = await fetchImpl(`${base}/v1/requests`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            location: input.location,
            offer: input.offer,
            start: input.start,
            name: input.name,
            email: input.email,
            phone: input.phone,
            ...(input.message.trim() === '' ? {} : { message: input.message }),
            // The form cannot be sent without the consent, see `validateContact`.
            consent: true,
            locale: input.locale,
            website: input.website,
          }),
        })
      } catch {
        return { ok: false, reason: 'failed', field: null }
      }
      if (response.ok) {
        const body = (await response.json()) as Partial<Receipt>
        return { ok: true, receipt: body.reference ? (body as Receipt) : null }
      }
      if (response.status === 409) return { ok: false, reason: 'slot_unavailable', field: null }
      if (response.status === 429) return { ok: false, reason: 'rate_limited', field: null }
      if (response.status === 400) {
        let field: string | null = null
        try {
          const body = (await response.json()) as { error?: { field?: string | null } }
          field = body.error?.field ?? null
        } catch {
          // No details available.
        }
        return { ok: false, reason: 'invalid', field }
      }
      return { ok: false, reason: 'failed', field: null }
    },
  }
}
