import { DAY, isFeedFresh } from '@studio-booking/core'
import type { EpochMs } from '@studio-booking/core'
import type { AdminRepository } from '../admin/repository'
import type { CalendarProvider, CalendarSource } from '../calendar/provider'
import { manageUrl } from '../mail/delivery'
import type { Mailer } from '../mail/mailer'
import { paymentAlert, calendarAlert, deliveryAlert } from '../mail/templates'
import type { AlertCalendar, MailSettings } from '../mail/templates'
import type { MailKind, RequestsRepository } from '../requests/repository'
import type { SlotsRepository, TenantConfig } from '../slots/repository'

/**
 * Tells the operator about failures that would otherwise go unnoticed: calendars that cannot be
 * read (customers then simply see no free times), e-mails that were given up, payment
 * details that could not be produced. The messages go straight to the mailer, best effort – they are about
 * the system, not about a request, and must not depend on the outbox that may be the problem.
 */
export interface AlertDeps {
  repository: SlotsRepository
  requests: RequestsRepository
  admin: AdminRepository
  calendar: CalendarProvider
  mailer: Mailer
  mail: MailSettings
  linkSecret: string
  now: () => EpochMs
}

/** Every configured calendar once, with what the operator recognises it by (never its link or ID). */
function describedSources(
  config: TenantConfig,
): { source: CalendarSource; calendar: AlertCalendar }[] {
  const rooms = config.locations.flatMap((location) =>
    location.studios.flatMap((studio) =>
      studio.rooms.flatMap((room) =>
        room.calendarSource
          ? [
              {
                source: room.calendarSource,
                calendar: {
                  kind: 'room' as const,
                  name: `${location.name} – ${studio.name} – ${room.name}`,
                },
              },
            ]
          : [],
      ),
    ),
  )
  // An «available» calendar without a location is listed under every location: name it once.
  const available = new Map<string, { source: CalendarSource; locations: string[] }>()
  for (const location of config.locations) {
    for (const source of location.availabilitySources) {
      const entry = available.get(source.id) ?? { source, locations: [] }
      entry.locations.push(location.name)
      available.set(source.id, entry)
    }
  }
  return [
    ...rooms,
    ...[...available.values()].map(({ source, locations }) => ({
      source,
      calendar: {
        kind: 'available' as const,
        locations: locations.length === config.locations.length ? null : locations.join(', '),
      },
    })),
    ...config.blockedSources.map((source) => ({ source, calendar: { kind: 'blocked' as const } })),
  ]
}

export interface CalendarHealth {
  /** Calendars that cannot be read right now. */
  unreadable: number
  /** Of those, the ones the operator has just been told about. */
  alerted: number
  /** Calendars that can be read again after an alert. */
  recovered: number
}

/**
 * Reads every calendar (which also keeps the cache warm) and tells the operator once about each
 * one that cannot be read – «cannot be read» as the slot calculation sees it: no successful
 * read within the allowed age. A calendar that works again can be reported again later.
 */
export async function checkCalendarHealth(
  deps: AlertDeps,
  tenantSlug: string,
): Promise<CalendarHealth> {
  const config = await deps.repository.loadTenantConfig(tenantSlug)
  if (!config) return { unreadable: 0, alerted: 0, recovered: 0 }
  const now = deps.now()
  const stored = new Map(
    (await deps.admin.listCalendarSources(config.tenantId)).map((s) => [s.id, s]),
  )
  const unreadable: { id: string; calendar: AlertCalendar }[] = []
  const readable: string[] = []
  for (const { source, calendar } of describedSources(config)) {
    const feed = await deps.calendar
      .getFeed(source, { start: now, end: now + DAY })
      .catch(() => null)
    if (isFeedFresh(feed, now, config.settings)) readable.push(source.id)
    else unreadable.push({ id: source.id, calendar })
  }

  const recovered = readable.filter((id) => stored.get(id)?.failureNotifiedAt != null)
  if (recovered.length > 0) await deps.admin.setFailureNotified(config.tenantId, recovered, null)

  const fresh = unreadable.filter(({ id }) => stored.get(id)?.failureNotifiedAt == null)
  let alerted = 0
  if (fresh.length > 0) {
    // The status may have changed during the reads above: take the reason from the latest one.
    const latest = new Map(
      (await deps.admin.listCalendarSources(config.tenantId)).map((s) => [s.id, s.lastSyncError]),
    )
    try {
      await deps.mailer.send(
        calendarAlert(
          config.operatorLocale,
          deps.mail,
          fresh.map(({ id, calendar }) => ({ calendar, error: latest.get(id) ?? null })),
        ),
      )
      // Only remembered once the message is out: otherwise the next check tries again.
      await deps.admin.setFailureNotified(
        config.tenantId,
        fresh.map(({ id }) => id),
        now,
      )
      alerted = fresh.length
    } catch {
      // tried again with the next check
    }
  }
  return { unreadable: unreadable.length, alerted, recovered: recovered.length }
}

/** Tells the operator about e-mails that were given up for good. Returns how many alerts went out. */
export async function alertGivenUpMail(
  deps: AlertDeps,
  tenantSlug: string,
  givenUp: { requestId: string; kind: MailKind }[],
): Promise<number> {
  if (givenUp.length === 0) return 0
  const config = await deps.repository.loadTenantConfig(tenantSlug)
  if (!config) return 0
  let sent = 0
  for (const { requestId, kind } of givenUp) {
    const request = await deps.requests.findRequest(config.tenantId, requestId)
    if (!request) continue
    try {
      await deps.mailer.send(
        deliveryAlert(config.operatorLocale, deps.mail, {
          reference: request.reference,
          kind,
          manageUrl: manageUrl(request, deps),
        }),
      )
      sent++
    } catch {
      // If e-mail does not work at all, this message cannot get through either.
    }
  }
  return sent
}

/** Tells the operator that payment details could not be produced for an e-mail. */
export async function alertMissingPayment(
  deps: AlertDeps,
  tenantSlug: string,
  reference: string,
): Promise<boolean> {
  const config = await deps.repository.loadTenantConfig(tenantSlug)
  if (!config) return false
  try {
    await deps.mailer.send(paymentAlert(config.operatorLocale, deps.mail, reference))
    return true
  } catch {
    return false
  }
}
