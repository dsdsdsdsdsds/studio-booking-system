import { Hono } from 'hono'
import { cors } from 'hono/cors'
import type { CatalogRepository } from './admin/catalog'
import type { AdminRepository } from './admin/repository'
import type { Mailer } from './mail/mailer'
import type { PaymentSettingsStore } from './payment/settings'
import { actionsRoute } from './routes/actions'
import type { ActionsRouteOptions } from './routes/actions'
import { adminRoute } from './routes/admin'
import { configRoute } from './routes/config'
import { customerRoute } from './routes/customer'
import { assistantGuideRoute, openApiRoute } from './routes/docs'
import { feedRoute } from './routes/feed'
import { requestsRoute } from './routes/requests'
import type { RequestsRouteOptions } from './routes/requests'
import { slotsRoute } from './routes/slots'
import type { SlotsRouteOptions } from './routes/slots'

export interface AppOptions extends SlotsRouteOptions, RequestsRouteOptions, ActionsRouteOptions {
  /** Origins allowed to call the API from the browser (the statically generated website). */
  corsOrigins?: string[]
  /** Settings pages for the operator; left out, there are none. */
  admin?: {
    repository: AdminRepository
    catalog: CatalogRepository
    paymentSettings: PaymentSettingsStore
    mailer: Mailer
  }
}

export function createApp(options: AppOptions) {
  const app = new Hono()

  const allowedOrigins = options.corsOrigins ?? []
  app.use('/v1/*', cors({ origin: (origin) => (allowedOrigins.includes(origin) ? origin : null) }))
  app.get('/health', (c) => c.json({ status: 'ok' }))
  const docs = { serverUrl: options.mail.publicApiUrl }
  app.route('/v1/openapi.json', openApiRoute(docs))
  app.route('/llms.txt', assistantGuideRoute(docs))
  app.route('/v1/config', configRoute(options))
  app.route('/v1/slots', slotsRoute(options))
  app.route('/v1/requests', requestsRoute(options))
  // Pages behind the operator's signed links; deliberately outside /v1 and without CORS.
  app.route('/a', actionsRoute(options))
  // The customer's own page (accept an alternative, cancel), also behind a signed link.
  app.route('/r', customerRoute(options))
  // Settings for the operator, behind a login link sent to her own address.
  if (options.admin) {
    // Her appointments as a calendar to subscribe to; the address is switched on in the settings.
    app.route('/feed', feedRoute({ ...options, admin: options.admin.repository }))
    app.route(
      '/admin',
      adminRoute({
        ...options,
        admin: options.admin.repository,
        catalog: options.admin.catalog,
        paymentSettings: options.admin.paymentSettings,
        mailer: options.admin.mailer,
      }),
    )
  }

  app.onError((error, c) => {
    console.error(error)
    return c.json({ error: { code: 'internal_error', message: 'Internal server error' } }, 500)
  })

  return app
}
