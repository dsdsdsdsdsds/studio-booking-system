import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { resolveLocale } from '../i18n/locale'
import { RequestError, submitRequest } from '../requests/service'
import type { RequestsServiceDeps } from '../requests/service'
import { SlotsQueryError } from '../slots/service'
import { RateLimiter } from './rate-limit'
import type { RateLimitOptions } from './rate-limit'
import { requestBodySchema } from './requests.schema'

export interface RequestsRouteOptions extends RequestsServiceDeps {
  tenantSlug: string
  /** Requests per client and window; default 5 per 10 minutes. */
  rateLimit?: RateLimitOptions
  /** Identifies the client for the rate limit (normally its IP address). */
  clientKey?: (c: Context) => string
  /** Called after a request was stored, so that its e-mails go out right away. */
  onMailQueued?: () => void
}

const DEFAULT_RATE_LIMIT: RateLimitOptions = { limit: 5, windowMs: 10 * 60_000 }
/** Far more than the form can send. */
const MAX_BODY_BYTES = 16 * 1024

function error(c: Context, status: 400 | 404 | 409 | 413 | 429, code: string, message: string) {
  return c.json({ error: { code, message } }, status)
}

export function requestsRoute(options: RequestsRouteOptions) {
  const limiter = new RateLimiter(options.rateLimit ?? DEFAULT_RATE_LIMIT)
  const clientKey = options.clientKey ?? (() => 'unknown')

  return new Hono().post(
    '/',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => error(c, 413, 'body_too_large', 'Request body is too large'),
    }),
    async (c) => {
      c.header('Cache-Control', 'no-store')
      const limit = limiter.check(clientKey(c), options.now())
      if (!limit.allowed) {
        c.header('Retry-After', String(Math.ceil(limit.retryAfterMs / 1000)))
        return error(c, 429, 'rate_limited', 'Too many requests, please try again later')
      }

      let json: unknown
      try {
        json = await c.req.json()
      } catch {
        return error(c, 400, 'invalid_body', 'Body must be JSON')
      }
      const parsed = requestBodySchema.safeParse(json)
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        return c.json(
          {
            error: {
              code: 'invalid_body',
              message: issue?.message ?? 'Invalid body',
              field: issue?.path.join('.') ?? null,
            },
          },
          400,
        )
      }
      const body = parsed.data

      // Honeypot filled in: answer like a success, but store nothing.
      if (body.website !== undefined && body.website !== '') {
        return c.json({ status: 'requested' }, 201)
      }

      try {
        const receipt = await submitRequest(options, {
          tenantSlug: options.tenantSlug,
          location: body.location,
          offer: body.offer,
          start: body.start,
          name: body.name,
          email: body.email,
          phone: body.phone,
          locale: resolveLocale(body.locale),
          ...(body.submittedBy ? { submittedBy: body.submittedBy } : {}),
          ...(body.message !== undefined ? { message: body.message } : {}),
        })
        const { created, ...publicReceipt } = receipt
        if (created) options.onMailQueued?.()
        return c.json(publicReceipt, created ? 201 : 200)
      } catch (cause) {
        if (cause instanceof RequestError && cause.code === 'slot_unavailable') {
          return error(c, 409, cause.code, cause.message)
        }
        if (cause instanceof SlotsQueryError && cause.code !== 'unknown_tenant') {
          return error(c, cause.code === 'invalid_range' ? 400 : 404, cause.code, cause.message)
        }
        throw cause
      }
    },
  )
}
