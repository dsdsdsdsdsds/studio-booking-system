import { and, eq } from 'drizzle-orm'
import { offerSlug } from '../admin/catalog'
import type {
  CatalogRepository,
  LocationInput,
  OfferInput,
  RoomInput,
  StudioInput,
} from '../admin/catalog'
import type { Db } from './client'
import { locations, offers, rooms, studios } from './schema'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Studios, rooms and offers in Postgres, for the settings pages. */
export class DrizzleCatalogRepository implements CatalogRepository {
  constructor(private readonly db: Db) {}

  async updateLocation(tenantId: string, id: string, input: LocationInput): Promise<boolean> {
    if (!UUID.test(id)) return false
    const updated = await this.db
      .update(locations)
      .set({ name: input.name, status: input.status })
      .where(and(eq(locations.tenantId, tenantId), eq(locations.id, id)))
      .returning({ id: locations.id })
    return updated.length > 0
  }

  async saveStudio(
    tenantId: string,
    id: string | null,
    input: StudioInput,
  ): Promise<string | null> {
    const { locationId, ...fields } = input
    if (id === null) {
      if (!UUID.test(locationId)) return null
      const [location] = await this.db
        .select({ id: locations.id })
        .from(locations)
        .where(and(eq(locations.tenantId, tenantId), eq(locations.id, locationId)))
      if (!location) return null
      const [created] = await this.db
        .insert(studios)
        .values({ ...fields, tenantId, locationId })
        .returning({ id: studios.id })
      return created?.id ?? null
    }
    if (!UUID.test(id)) return null
    const [updated] = await this.db
      .update(studios)
      .set(fields)
      .where(and(eq(studios.tenantId, tenantId), eq(studios.id, id)))
      .returning({ id: studios.id })
    return updated?.id ?? null
  }

  async deleteStudio(tenantId: string, id: string): Promise<boolean> {
    if (!UUID.test(id)) return false
    // Rooms and their calendars go with the studio (foreign keys); requests only lose the link.
    const deleted = await this.db
      .delete(studios)
      .where(and(eq(studios.tenantId, tenantId), eq(studios.id, id)))
      .returning({ id: studios.id })
    return deleted.length > 0
  }

  async saveRoom(tenantId: string, id: string | null, input: RoomInput): Promise<string | null> {
    if (id === null) {
      if (!UUID.test(input.studioId)) return null
      const [studio] = await this.db
        .select({ id: studios.id })
        .from(studios)
        .where(and(eq(studios.tenantId, tenantId), eq(studios.id, input.studioId)))
      if (!studio) return null
      const [created] = await this.db
        .insert(rooms)
        .values({ tenantId, studioId: studio.id, name: input.name, priority: input.priority })
        .returning({ id: rooms.id })
      return created?.id ?? null
    }
    if (!UUID.test(id)) return null
    const [updated] = await this.db
      .update(rooms)
      .set({ name: input.name, priority: input.priority })
      .where(and(eq(rooms.tenantId, tenantId), eq(rooms.id, id)))
      .returning({ id: rooms.id })
    return updated?.id ?? null
  }

  async deleteRoom(tenantId: string, id: string): Promise<boolean> {
    if (!UUID.test(id)) return false
    const deleted = await this.db
      .delete(rooms)
      .where(and(eq(rooms.tenantId, tenantId), eq(rooms.id, id)))
      .returning({ id: rooms.id })
    return deleted.length > 0
  }

  async saveOffer(tenantId: string, id: string | null, input: OfferInput): Promise<string | null> {
    if (id === null) {
      return this.db.transaction(async (tx) => {
        const taken = await tx
          .select({ slug: offers.slug })
          .from(offers)
          .where(eq(offers.tenantId, tenantId))
        const [created] = await tx
          .insert(offers)
          .values({
            ...input,
            tenantId,
            slug: offerSlug(
              input.name,
              taken.map((o) => o.slug),
            ),
          })
          .returning({ id: offers.id })
        return created?.id ?? null
      })
    }
    if (!UUID.test(id)) return null
    const [updated] = await this.db
      .update(offers)
      .set(input)
      .where(and(eq(offers.tenantId, tenantId), eq(offers.id, id)))
      .returning({ id: offers.id })
    return updated?.id ?? null
  }
}
