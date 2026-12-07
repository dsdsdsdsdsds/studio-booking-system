import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { resolveLocale } from '../i18n/locale'
import { SlotsQueryError, getSlots } from '../slots/service'
import type { SlotsErrorCode, SlotsQuery, SlotsServiceDeps } from '../slots/service'
import { slotsQuerySchema } from './slots.schema'

const STATUS: Record<SlotsErrorCode, 400 | 404 | 500> = {
  unknown_offer: 404,
  unknown_location: 404,
  invalid_range: 400,
  // A missing tenant is a configuration problem of this instance, not a client error.
  unknown_tenant: 500,
}

export interface SlotsRouteOptions extends SlotsServiceDeps {
  tenantSlug: string
}

export function slotsRoute(options: SlotsRouteOptions) {
  return new Hono().get(
    '/',
    zValidator('query', slotsQuerySchema, (result, c) => {
      if (!result.success) {
        return c.json(
          {
            error: {
              code: 'invalid_query',
              message: result.error.issues[0]?.message ?? 'Invalid query',
            },
          },
          400,
        )
      }
    }),
    async (c) => {
      const { locations, offer, from, to, locale } = c.req.valid('query')
      const query: SlotsQuery = {
        tenantSlug: options.tenantSlug,
        offer,
        locale: resolveLocale(locale),
        ...(locations ? { locations } : {}),
        ...(from !== undefined ? { from } : {}),
        ...(to !== undefined ? { to } : {}),
      }
      try {
        const result = await getSlots(options, query)
        // Availability changes constantly; never let a cache serve stale slots.
        c.header('Cache-Control', 'no-store')
        return c.json(result)
      } catch (error) {
        if (error instanceof SlotsQueryError) {
          return c.json({ error: { code: error.code, message: error.message } }, STATUS[error.code])
        }
        throw error
      }
    },
  )
}
