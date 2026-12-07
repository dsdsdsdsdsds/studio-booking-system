import { Hono } from 'hono'
import { buildAssistantGuide, buildOpenApiDocument } from './openapi'

export interface DocsRouteOptions {
  /** Public base URL of this API. */
  serverUrl: string
}

/** `GET /v1/openapi.json` – description of the public API for programs. */
export function openApiRoute(options: DocsRouteOptions) {
  const document = buildOpenApiDocument(options)
  return new Hono().get('/', (c) => {
    c.header('Cache-Control', 'public, max-age=300')
    return c.json(document)
  })
}

/** `GET /llms.txt` – the same in a few plain sentences, for AI assistants. */
export function assistantGuideRoute(options: DocsRouteOptions) {
  const guide = buildAssistantGuide(options)
  return new Hono().get('/', (c) => {
    c.header('Cache-Control', 'public, max-age=300')
    return c.text(guide)
  })
}
