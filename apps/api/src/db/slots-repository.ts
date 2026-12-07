import type { Commitment, Interval } from '@studio-booking/core'
import { asc, eq } from 'drizzle-orm'
import type { CalendarSource } from '../calendar/provider'
import type { SlotsRepository, TenantConfig } from '../slots/repository'
import type { Db } from './client'
import { selectCommitments } from './commitments'
import { calendarSources, locations, offers, rooms, settings, studios, tenants } from './schema'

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
      tenantName: tenant.name,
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
      requestExpiryHours: rules.requestExpiryHours,
      retentionDays: rules.retentionDays,
      freeCancellationHours: rules.freeCancellationHours,
      expiryReminderHours: rules.expiryReminderHours,
      operatorLocale: rules.operatorLocale,
      privacyUrl: rules.privacyUrl,
      termsUrl: rules.termsUrl,
      payee:
        rules.payeeName && rules.payeeIban && rules.payeePostalCode && rules.payeeCity
          ? {
              name: rules.payeeName,
              iban: rules.payeeIban,
              street: rules.payeeStreet,
              buildingNumber: rules.payeeBuildingNumber,
              postalCode: rules.payeePostalCode,
              city: rules.payeeCity,
              country: rules.payeeCountry,
              vat:
                rules.vatNumber && rules.vatRateBasisPoints !== null && rules.vatRateBasisPoints > 0
                  ? { number: rules.vatNumber, rateBasisPoints: rules.vatRateBasisPoints }
                  : null,
            }
          : null,
      offers: offerRows.map((offer) => ({
        id: offer.id,
        slug: offer.slug,
        name: offer.name,
        nameI18n: offer.nameI18n,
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
            name: studio.name,
            address: studio.address,
            bookingPortalUrl: studio.bookingPortalUrl,
            bookingSystem: studio.bookingSystem,
            priority: studio.priority,
            areaDescription: studio.areaDescription,
            areaDescriptionI18n: studio.areaDescriptionI18n,
            openingHours: studio.openingHours,
            paymentRoute: studio.paymentRoute,
            rooms: roomRows
              .filter((room) => room.studioId === studio.id)
              .map((room) => ({
                id: room.id,
                name: room.name,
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

  async loadCommitments(
    tenantId: string,
    range: Interval,
    excludeRequestId?: string,
  ): Promise<Commitment[]> {
    return selectCommitments(this.db, tenantId, range, excludeRequestId)
  }
}
