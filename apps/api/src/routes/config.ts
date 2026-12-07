import { Hono } from 'hono'
import { LOCALES, localized, resolveLocale } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { SlotsRepository } from '../slots/repository'

export interface ConfigRouteOptions {
  repository: SlotsRepository
  tenantSlug: string
}

/** What the request form needs to know up front. Never contains studios or addresses (K8). */
export interface PublicConfig {
  timezone: string
  /** Active locations in display order. */
  locations: { slug: string; name: string }[]
  /** Offers that can be requested through the form. */
  offers: {
    slug: string
    name: string
    durationMinutes: number
    priceRappen: number
    currency: string
  }[]
  /** A request is answered within this many hours (K5). */
  answerWithinHours: number
  /** `false` = a request does not reserve its time until it is confirmed. */
  requestsHoldSlot: boolean
  /** Language of the translated texts in this answer. */
  locale: Locale
  /** Languages the form can be shown in. */
  locales: readonly Locale[]
  /** Links for the consent (K6); `null` = not set. */
  privacyUrl: string | null
  termsUrl: string | null
}

export function configRoute(options: ConfigRouteOptions) {
  return new Hono().get('/', async (c) => {
    const config = await options.repository.loadTenantConfig(options.tenantSlug)
    // A missing tenant is a configuration problem of this instance, not a client error.
    if (!config) throw new Error(`Unknown tenant "${options.tenantSlug}"`)
    const locale = resolveLocale(c.req.query('locale'))
    const body: PublicConfig = {
      timezone: config.timezone,
      locations: config.locations
        .filter((location) => location.status === 'active')
        .map(({ slug, name }) => ({ slug, name })),
      offers: config.offers
        .filter((offer) => offer.bookable)
        .map(({ slug, name, nameI18n, durationMinutes, priceRappen, currency }) => ({
          slug,
          name: localized(name, nameI18n, locale),
          durationMinutes,
          priceRappen,
          currency,
        })),
      answerWithinHours: config.requestExpiryHours,
      requestsHoldSlot: config.settings.pendingRequestsBlock,
      locale,
      locales: LOCALES,
      privacyUrl: config.privacyUrl,
      termsUrl: config.termsUrl,
    }
    c.header('Cache-Control', 'no-store')
    return c.json(body)
  })
}
