import { DAY } from '@studio-booking/core'
import type { EpochMs } from '@studio-booking/core'
import { Hono } from 'hono'
import type { AdminRepository } from '../admin/repository'
import { signFeedToken, verifyFeedToken } from '../links/tokens'
import { appointmentsFeed } from '../mail/templates'
import type { MailSettings } from '../mail/templates'
import type { RequestsRepository } from '../requests/repository'
import type { SlotsRepository } from '../slots/repository'

export interface FeedRouteOptions {
  repository: SlotsRepository
  requests: RequestsRepository
  admin: AdminRepository
  mail: MailSettings
  linkSecret: string
  tenantSlug: string
  now: () => EpochMs
}

/** Past appointments stay in the feed this long, so that the calendar keeps a recent history. */
const FEED_PAST = 30 * DAY

/** Address a calendar app subscribes to. Whoever has it can read the appointments. */
export function feedUrl(feedId: string, deps: Pick<FeedRouteOptions, 'mail' | 'linkSecret'>) {
  const token = signFeedToken(feedId, deps.linkSecret)
  return `${deps.mail.publicApiUrl.replace(/\/+$/, '')}/feed/${token}.ics`
}

/**
 * The operator's confirmed appointments as a calendar to subscribe to (read by calendar apps,
 * so without a login): the link itself is the key. It is only valid while it names the feed
 * stored in the settings; renewing or switching off the feed there revokes it.
 */
export function feedRoute(options: FeedRouteOptions) {
  return new Hono().get('/:file', async (c) => {
    const feedId = verifyFeedToken(c.req.param('file').replace(/\.ics$/, ''), options.linkSecret)
    const config = feedId ? await options.repository.loadTenantConfig(options.tenantSlug) : null
    const settings = config ? await options.admin.getSettings(config.tenantId) : null
    if (!config || !settings || settings.calendarFeedId !== feedId) {
      return c.text('Not found', 404)
    }
    const appointments = await options.requests.listConfirmed(
      config.tenantId,
      options.now() - FEED_PAST,
    )
    c.header('Cache-Control', 'private, no-store')
    c.header('X-Robots-Tag', 'noindex, nofollow')
    c.header('Content-Type', 'text/calendar; charset=utf-8')
    return c.body(appointmentsFeed(settings.operatorLocale, options.mail, config, appointments))
  })
}
