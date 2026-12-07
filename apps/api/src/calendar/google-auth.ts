import { createPrivateKey, createSign } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import type { EpochMs } from '@studio-booking/core'
import { z } from 'zod'
import { CalendarFetchError } from './errors'
import { DEFAULT_FETCH_TIMEOUT_MS, fetchText } from './http'
import type { FetchLike } from './http'

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
/** Read-only: the system never writes into calendars through this account. */
export const GOOGLE_CALENDAR_READONLY_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly'

const TOKEN_LIFETIME_SECONDS = 3600
/** A token is replaced this long before it expires. */
const EXPIRY_MARGIN_MS = 60_000

export interface AccessTokenSource {
  getAccessToken(): Promise<string>
  /** Forget the cached token (after a 401). */
  invalidate(): void
}

export interface ServiceAccountOptions {
  clientEmail: string
  /** PEM private key of the service account; literal `\n` sequences are accepted. */
  privateKey: string
  fetch: FetchLike
  now: () => EpochMs
  timeoutMs?: number
}

const tokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
})

function base64url(value: string): string {
  return Buffer.from(value).toString('base64url')
}

/** Parses the PEM key from the environment; throws if it is not a usable private key. */
export function parseServiceAccountKey(privateKey: string): KeyObject {
  return createPrivateKey(privateKey.replace(/\\n/g, '\n'))
}

/**
 * OAuth 2.0 service-account flow without an SDK: a JWT signed with the account's key is
 * exchanged for a short-lived access token (scope `calendar.readonly`), which is cached.
 */
export class ServiceAccountTokenSource implements AccessTokenSource {
  private readonly key: KeyObject
  private cached: { token: string; expiresAt: EpochMs } | null = null
  private pending: Promise<string> | null = null

  constructor(private readonly options: ServiceAccountOptions) {
    this.key = parseServiceAccountKey(options.privateKey)
  }

  invalidate(): void {
    this.cached = null
  }

  async getAccessToken(): Promise<string> {
    if (this.cached && this.options.now() < this.cached.expiresAt - EXPIRY_MARGIN_MS) {
      return this.cached.token
    }
    this.pending ??= this.requestToken().finally(() => {
      this.pending = null
    })
    return this.pending
  }

  private assertion(now: EpochMs): string {
    const issuedAt = Math.floor(now / 1000)
    const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
    const claims = base64url(
      JSON.stringify({
        iss: this.options.clientEmail,
        scope: GOOGLE_CALENDAR_READONLY_SCOPE,
        aud: GOOGLE_TOKEN_URL,
        iat: issuedAt,
        exp: issuedAt + TOKEN_LIFETIME_SECONDS,
      }),
    )
    const signature = createSign('RSA-SHA256')
      .update(`${header}.${claims}`)
      .sign(this.key)
      .toString('base64url')
    return `${header}.${claims}.${signature}`
  }

  private async requestToken(): Promise<string> {
    const now = this.options.now()
    const response = await fetchText(
      this.options.fetch,
      GOOGLE_TOKEN_URL,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: this.assertion(now),
        }).toString(),
      },
      this.options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS,
    )
    if (!response.ok) {
      // The body may echo details of the account; only the status is passed on.
      throw new CalendarFetchError('auth', `token request failed (HTTP ${response.status})`)
    }
    let parsed: z.infer<typeof tokenResponse>
    try {
      parsed = tokenResponse.parse(JSON.parse(response.body))
    } catch {
      throw new CalendarFetchError('auth', 'token response is not usable')
    }
    this.cached = { token: parsed.access_token, expiresAt: now + parsed.expires_in * 1000 }
    return parsed.access_token
  }
}
