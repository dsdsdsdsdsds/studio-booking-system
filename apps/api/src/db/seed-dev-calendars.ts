import { eq } from 'drizzle-orm'
import type { Db } from './client'
import { calendarSources, locations, rooms } from './schema'

/** Marker in `external_ref`: not a real calendar, only meaningful with CALENDAR_PROVIDER=fixture. */
export const DEV_CALENDAR_REF = 'dev-fixture'

/**
 * Local development ONLY: gives every room and every location a placeholder calendar source so
 * that the dev fixture provider returns slots right after seeding. The placeholders point to no
 * real calendar; with any other provider they are unreachable and therefore yield no slots.
 * Idempotent: rooms and locations that already have a source are left untouched.
 */
export async function seedDevCalendarSources(db: Db, tenantId: string): Promise<number> {
  return db.transaction(async (tx) => {
    const existing = await tx
      .select()
      .from(calendarSources)
      .where(eq(calendarSources.tenantId, tenantId))
    const roomsWithSource = new Set(existing.map((source) => source.roomId))
    const locationsWithSource = new Set(
      existing.filter((s) => s.role === 'own_availability').map((s) => s.locationId),
    )

    const roomRows = await tx.select().from(rooms).where(eq(rooms.tenantId, tenantId))
    const locationRows = await tx.select().from(locations).where(eq(locations.tenantId, tenantId))

    const values = [
      ...roomRows
        .filter((room) => !roomsWithSource.has(room.id))
        .map((room) => ({
          tenantId,
          role: 'room' as const,
          roomId: room.id,
          type: 'ical' as const,
          externalRef: DEV_CALENDAR_REF,
        })),
      ...locationRows
        .filter((location) => !locationsWithSource.has(location.id))
        .map((location) => ({
          tenantId,
          role: 'own_availability' as const,
          locationId: location.id,
          type: 'google' as const,
          externalRef: DEV_CALENDAR_REF,
        })),
    ]
    if (values.length > 0) await tx.insert(calendarSources).values(values)
    return values.length
  })
}
