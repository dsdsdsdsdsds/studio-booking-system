import { createHmac, timingSafeEqual } from 'node:crypto'
import type { EpochMs } from '@studio-booking/core'

/**
 * Link tokens: HMAC-signed capabilities for exactly one request, used instead of a login
 * (Pflichtenheft, section 8). Two kinds that can never be exchanged for one another:
 *
 * - `v1` – the operator's link: confirm, decline, propose alternatives, cancel, mark as paid.
 * - `c1` – the customer's link: accept an alternative, cancel or withdraw their own request.
 *
 * Format: `<kind>.<request>.<expiry>.<signature>`; the kind is part of what is signed.
 *
 * The settings pages use the same scheme with the tenant as subject: `l1` is the login link sent
 * to the operator's address, `s1` the session kept in a cookie afterwards. `k1` is the link of
 * the appointments feed a calendar app subscribes to; its subject is the feed's current name
 * (`settings.calendar_feed_id`), so renewing that name revokes the link.
 */
type Kind = 'v1' | 'c1' | 'l1' | 's1' | 'k1'

/** Request IDs are UUIDs (in tests short names); anything URL-safe without dots is accepted. */
const ID = /^[A-Za-z0-9_-]{1,64}$/

function signature(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

function sign(kind: Kind, requestId: string, expiresAt: EpochMs, secret: string): string {
  if (!ID.test(requestId)) throw new Error('Request ID cannot be signed')
  const payload = `${kind}.${requestId}.${Math.floor(expiresAt / 1000)}`
  return `${payload}.${signature(payload, secret)}`
}

function verify(kind: Kind, token: string, now: EpochMs, secret: string): string | null {
  const parts = token.split('.')
  if (parts.length !== 4) return null
  const [given, requestId, expiry, sig] = parts as [string, string, string, string]
  if (given !== kind || !/^\d{1,12}$/.test(expiry)) return null
  const expected = Buffer.from(signature(`${given}.${requestId}.${expiry}`, secret))
  const actual = Buffer.from(sig)
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null
  if (Number(expiry) * 1000 <= now) return null
  return requestId
}

/** Token for the operator's page of one request. Only the operator ever receives it. */
export function signManageToken(requestId: string, expiresAt: EpochMs, secret: string): string {
  return sign('v1', requestId, expiresAt, secret)
}

/** Returns the request ID if the token is a genuine, unexpired operator token, else `null`. */
export function verifyManageToken(token: string, now: EpochMs, secret: string): string | null {
  return verify('v1', token, now, secret)
}

/** Token for the customer's page of their own request; sent to the customer by e-mail. */
export function signCustomerToken(requestId: string, expiresAt: EpochMs, secret: string): string {
  return sign('c1', requestId, expiresAt, secret)
}

/** Returns the request ID if the token is a genuine, unexpired customer token, else `null`. */
export function verifyCustomerToken(token: string, now: EpochMs, secret: string): string | null {
  return verify('c1', token, now, secret)
}

/** Login link for the settings pages, sent to the operator's e-mail address. */
export function signLoginToken(tenantSlug: string, expiresAt: EpochMs, secret: string): string {
  return sign('l1', tenantSlug, expiresAt, secret)
}

export function verifyLoginToken(token: string, now: EpochMs, secret: string): string | null {
  return verify('l1', token, now, secret)
}

/** Session of the settings pages (cookie value). */
export function signSessionToken(tenantSlug: string, expiresAt: EpochMs, secret: string): string {
  return sign('s1', tenantSlug, expiresAt, secret)
}

export function verifySessionToken(token: string, now: EpochMs, secret: string): string | null {
  return verify('s1', token, now, secret)
}

/** Calendar apps keep the link for good, so it does not expire; it is revoked by renewing it. */
const FEED_LINK_EXPIRY: EpochMs = Date.UTC(2100, 0, 1)

/** Link of the appointments feed; `feedId` is the name stored in the settings. */
export function signFeedToken(feedId: string, secret: string): string {
  return sign('k1', feedId, FEED_LINK_EXPIRY, secret)
}

/** Returns the feed name the token was issued for, or `null` if it is not genuine. */
export function verifyFeedToken(token: string, secret: string): string | null {
  return verify('k1', token, 0, secret)
}
