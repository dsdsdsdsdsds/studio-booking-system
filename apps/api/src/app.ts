import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { actionsRoute } from './routes/actions'
import type { ActionsRouteOptions } from './routes/actions'
import { configRoute } from './routes/config'
import { customerRoute } from './routes/customer'
import { assistantGuideRoute, openApiRoute } from './routes/docs'
import { requestsRoute } from './routes/requests'
import type { RequestsRouteOptions } from './routes/requests'
import { slotsRoute } from './routes/slots'
import type { SlotsRouteOptions } from './routes/slots'

export interface AppOptions extends SlotsRouteOptions, RequestsRouteOptions, ActionsRouteOptions {
  /** Origins allowed to call the API from the browser (the statically generated website). */
  corsOrigins?: string[]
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

  app.onError((error, c) => {
    console.error(error)
    return c.json({ error: { code: 'internal_error', message: 'Internal server error' } }, 500)
  })

  return app
}
