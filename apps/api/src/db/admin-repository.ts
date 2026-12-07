import type { EpochMs } from '@studio-booking/core'
import { and, asc, eq, inArray, ne } from 'drizzle-orm'
import type {
  AdminCalendarSource,
  AdminRepository,
  AdminSettings,
  CalendarSourceInput,
  SaveCalendarResult,
} from '../admin/repository'
import type { Db } from './client'
import { calendarSources, settings } from './schema'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function toSource(row: typeof calendarSources.$inferSelect): AdminCalendarSource {
  return {
    id: row.id,
    role: row.role,
    roomId: row.roomId,
    locationId: row.locationId,
    type: row.type,
    externalRef: row.externalRef,
    semantics: row.semantics,
    options: {
      tentative: row.countTentative,
      allDay: row.countAllDay,
      freeMarked: row.countFreeMarked,
      declined: row.countDeclined,
    },
    lastSyncedAt: row.lastSyncedAt?.getTime() ?? null,
    lastSyncError: row.lastSyncError,
    failureNotifiedAt: row.failureNotifiedAt?.getTime() ?? null,
  }
}

/** Settings and calendar sources in Postgres, for the settings pages. */
export class DrizzleAdminRepository implements AdminRepository {
  constructor(private readonly db: Db) {}

  async getSettings(tenantId: string): Promise<AdminSettings | null> {
    const [row] = await this.db.select().from(settings).where(eq(settings.tenantId, tenantId))
    if (!row) return null
    return {
      operatorLocale: row.operatorLocale,
      privacyUrl: row.privacyUrl,
      termsUrl: row.termsUrl,
      availabilityMode: row.availabilityMode,
      pendingRequestsBlock: row.pendingRequestsBlock,
      minLeadMinutes: row.minLeadMinutes,
      horizonDays: row.horizonDays,
      travelBufferMinutes: row.travelBufferMinutes,
      requestExpiryHours: row.requestExpiryHours,
      expiryReminderHours: row.expiryReminderHours,
      freeCancellationHours: row.freeCancellationHours,
      payeeName: row.payeeName,
      payeeIban: row.payeeIban,
      payeeStreet: row.payeeStreet,
      payeeBuildingNumber: row.payeeBuildingNumber,
      payeePostalCode: row.payeePostalCode,
      payeeCity: row.payeeCity,
      payeeCountry: row.payeeCountry,
      vatNumber: row.vatNumber,
      vatRateBasisPoints: row.vatRateBasisPoints,
    }
  }

  async updateSettings(
    tenantId: string,
    changes: Partial<AdminSettings>,
    at: EpochMs,
  ): Promise<void> {
    await this.db
      .update(settings)
      .set({ ...changes, updatedAt: new Date(at) })
      .where(eq(settings.tenantId, tenantId))
  }

  async listCalendarSources(tenantId: string): Promise<AdminCalendarSource[]> {
    const rows = await this.db
      .select()
      .from(calendarSources)
      .where(eq(calendarSources.tenantId, tenantId))
      .orderBy(asc(calendarSources.role), asc(calendarSources.createdAt))
    return rows.map(toSource)
  }

  async saveCalendarSource(
    tenantId: string,
    id: string | null,
    input: CalendarSourceInput,
  ): Promise<SaveCalendarResult> {
    if (id !== null && !UUID.test(id)) return { ok: false, reason: 'not_found' }
    return this.db.transaction(async (tx): Promise<SaveCalendarResult> => {
      if (input.role === 'room' && input.roomId) {
        const [other] = await tx
          .select({ id: calendarSources.id })
          .from(calendarSources)
          .where(
            and(
              eq(calendarSources.tenantId, tenantId),
              eq(calendarSources.roomId, input.roomId),
              ...(id === null ? [] : [ne(calendarSources.id, id)]),
            ),
          )
        if (other) return { ok: false, reason: 'room_taken' }
      }
      const values = {
        role: input.role,
        roomId: input.roomId,
        locationId: input.locationId,
        type: input.type,
        semantics: input.semantics,
        countTentative: input.options.tentative,
        countAllDay: input.options.allDay,
        countFreeMarked: input.options.freeMarked,
        countDeclined: input.options.declined,
      }
      if (id === null) {
        const [created] = await tx
          .insert(calendarSources)
          .values({ ...values, tenantId, externalRef: input.externalRef ?? '' })
          .returning({ id: calendarSources.id })
        return created ? { ok: true, id: created.id } : { ok: false, reason: 'not_found' }
      }
      const [stored] = await tx
        .select()
        .from(calendarSources)
        .where(and(eq(calendarSources.tenantId, tenantId), eq(calendarSources.id, id)))
      if (!stored) return { ok: false, reason: 'not_found' }
      const externalRef = input.externalRef ?? stored.externalRef
      // Another calendar behind this source: the old sync status says nothing about it.
      const replaced = externalRef !== stored.externalRef || input.type !== stored.type
      await tx
        .update(calendarSources)
        .set({
          ...values,
          externalRef,
          ...(replaced ? { lastSyncedAt: null, lastSyncError: null, failureNotifiedAt: null } : {}),
        })
        .where(and(eq(calendarSources.tenantId, tenantId), eq(calendarSources.id, id)))
      return { ok: true, id }
    })
  }

  async deleteCalendarSource(tenantId: string, id: string): Promise<boolean> {
    if (!UUID.test(id)) return false
    const deleted = await this.db
      .delete(calendarSources)
      .where(and(eq(calendarSources.tenantId, tenantId), eq(calendarSources.id, id)))
      .returning({ id: calendarSources.id })
    return deleted.length > 0
  }

  async setFailureNotified(tenantId: string, ids: string[], at: EpochMs | null): Promise<void> {
    const valid = ids.filter((id) => UUID.test(id))
    if (valid.length === 0) return
    await this.db
      .update(calendarSources)
      .set({ failureNotifiedAt: at === null ? null : new Date(at) })
      .where(and(eq(calendarSources.tenantId, tenantId), inArray(calendarSources.id, valid)))
  }
}
