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
 */
type Kind = 'v1' | 'c1'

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
