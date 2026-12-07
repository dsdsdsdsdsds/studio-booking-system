import { createHmac, timingSafeEqual } from 'node:crypto'
import type { EpochMs } from '@studio-booking/core'

const VERSION = 'v1'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Request IDs in tests are not UUIDs; anything URL-safe without dots is accepted. */
const ID = /^[A-Za-z0-9_-]{1,64}$/

function signature(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

/**
 * Link token that lets its holder manage one request (confirm, decline, mark as paid) without a
 * login (Pflichtenheft, section 8). It is an HMAC-signed capability: `v1.<request>.<expiry>.<sig>`.
 * Only the operator ever receives it.
 */
export function signManageToken(requestId: string, expiresAt: EpochMs, secret: string): string {
  if (!UUID.test(requestId) && !ID.test(requestId)) throw new Error('Request ID cannot be signed')
  const payload = `${VERSION}.${requestId}.${Math.floor(expiresAt / 1000)}`
  return `${payload}.${signature(payload, secret)}`
}

/** Returns the request ID if the token is genuine and not expired, otherwise `null`. */
export function verifyManageToken(token: string, now: EpochMs, secret: string): string | null {
  const parts = token.split('.')
  if (parts.length !== 4) return null
  const [version, requestId, expiry, given] = parts as [string, string, string, string]
  if (version !== VERSION || !/^\d{1,12}$/.test(expiry)) return null
  const expected = Buffer.from(signature(`${version}.${requestId}.${expiry}`, secret))
  const actual = Buffer.from(given)
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null
  if (Number(expiry) * 1000 <= now) return null
  return requestId
}
