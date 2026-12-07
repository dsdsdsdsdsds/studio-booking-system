import type { Commitment, Interval } from '@studio-booking/core'
import { and, asc, eq, gt, inArray, lt } from 'drizzle-orm'
import type { CalendarSource } from '../calendar/provider'
import type { SlotsRepository, TenantConfig } from '../slots/repository'
import type { Db } from './client'
import {
  calendarSources,
  locations,
  offers,
  requests,
  rooms,
  settings,
  studios,
  tenants,
} from './schema'

/** Reads the configuration and the commitments of a tenant from Postgres. */
export class DrizzleSlotsRepository implements SlotsRepository {
  constructor(private readonly db: Db) {}

  async loadTenantConfig(tenantSlug: string): Promise<TenantConfig | null> {
    const [tenant] = await this.db.select().from(tenants).where(eq(tenants.slug, tenantSlug))
    if (!tenant) return null
    const tenantId = tenant.id

    const [settingsRows, locationRows, studioRows, roomRows, offerRows, sourceRows] =
      await Promise.all([
        this.db.select().from(settings).where(eq(settings.tenantId, tenantId)),
        this.db
          .select()
          .from(locations)
          .where(eq(locations.tenantId, tenantId))
          .orderBy(asc(locations.sortOrder), asc(locations.slug)),
        this.db.select().from(studios).where(eq(studios.tenantId, tenantId)),
        this.db.select().from(rooms).where(eq(rooms.tenantId, tenantId)),
        this.db.select().from(offers).where(eq(offers.tenantId, tenantId)),
        this.db.select().from(calendarSources).where(eq(calendarSources.tenantId, tenantId)),
      ])
    const rules = settingsRows[0]
    if (!rules) return null

    const sources = sourceRows.map((row) => ({
      row,
      source: {
        id: row.id,
        tenantId: row.tenantId,
        role: row.role,
        type: row.type,
        externalRef: row.externalRef,
        semantics: row.semantics,
        options: {
          tentative: row.countTentative,
          allDay: row.countAllDay,
          freeMarked: row.countFreeMarked,
          declined: row.countDeclined,
        },
      } satisfies CalendarSource,
    }))

    return {
      tenantId,
      timezone: rules.timezone,
      settings: {
        availabilityMode: rules.availabilityMode,
        pendingRequestsBlock: rules.pendingRequestsBlock,
        minLeadMinutes: rules.minLeadMinutes,
        horizonDays: rules.horizonDays,
        slotGridMinutes: rules.slotGridMinutes,
        travelBufferMinutes: rules.travelBufferMinutes,
        feedMaxAgeMinutes: rules.feedMaxAgeMinutes,
      },
      offers: offerRows.map((offer) => ({
        id: offer.id,
        slug: offer.slug,
        name: offer.name,
        durationMinutes: offer.durationMinutes,
        priceRappen: offer.priceRappen,
        currency: offer.currency,
        bookable: offer.bookable,
      })),
      locations: locationRows.map((location) => ({
        id: location.id,
        slug: location.slug,
        name: location.name,
        timezone: location.timezone,
        status: location.status,
        availabilitySources: sources
          // An «available» calendar without a location applies to every location.
          .filter(
            (s) =>
              s.row.role === 'own_availability' &&
              (s.row.locationId === null || s.row.locationId === location.id),
          )
          .map((s) => s.source),
        studios: studioRows
          .filter((studio) => studio.locationId === location.id)
          .map((studio) => ({
            id: studio.id,
            priority: studio.priority,
            areaDescription: studio.areaDescription,
            openingHours: studio.openingHours,
            rooms: roomRows
              .filter((room) => room.studioId === studio.id)
              .map((room) => ({
                id: room.id,
                priority: room.priority,
                calendarSource:
                  sources.find((s) => s.row.role === 'room' && s.row.roomId === room.id)?.source ??
                  null,
              })),
          })),
      })),
      blockedSources: sources.filter((s) => s.row.role === 'own_blocked').map((s) => s.source),
    }
  }

  async loadCommitments(tenantId: string, range: Interval): Promise<Commitment[]> {
    const rows = await this.db
      .select({
        locationId: requests.locationId,
        startsAt: requests.startsAt,
        endsAt: requests.endsAt,
        status: requests.status,
        expiresAt: requests.expiresAt,
      })
      .from(requests)
      .where(
        and(
          eq(requests.tenantId, tenantId),
          inArray(requests.status, ['requested', 'confirmed']),
          gt(requests.endsAt, new Date(range.start)),
          lt(requests.startsAt, new Date(range.end)),
        ),
      )

    return rows.map((row): Commitment => {
      const base = {
        locationId: row.locationId,
        start: row.startsAt.getTime(),
        end: row.endsAt.getTime(),
      }
      if (row.status === 'confirmed') return { ...base, kind: 'confirmed' }
      // An open request without an expiry time blocks until it is processed.
      return row.expiresAt
        ? { ...base, kind: 'pending', expiresAt: row.expiresAt.getTime() }
        : { ...base, kind: 'pending' }
    })
  }
}
