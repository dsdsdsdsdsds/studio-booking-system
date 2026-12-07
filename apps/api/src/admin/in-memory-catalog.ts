import type { TenantConfig } from '../slots/repository'
import { offerSlug } from './catalog'
import type {
  CatalogRepository,
  LocationInput,
  OfferInput,
  RoomInput,
  StudioInput,
} from './catalog'

/** Changes a tenant configuration held in memory – for tests. */
export class InMemoryCatalogRepository implements CatalogRepository {
  private counter = 0

  constructor(private readonly config: TenantConfig) {}

  private owns(tenantId: string): boolean {
    return tenantId === this.config.tenantId
  }

  private studios() {
    return this.config.locations.flatMap((location) => location.studios)
  }

  async updateLocation(tenantId: string, id: string, input: LocationInput): Promise<boolean> {
    const location = this.config.locations.find((l) => this.owns(tenantId) && l.id === id)
    if (!location) return false
    Object.assign(location, input)
    return true
  }

  async saveStudio(
    tenantId: string,
    id: string | null,
    input: StudioInput,
  ): Promise<string | null> {
    if (!this.owns(tenantId)) return null
    const { locationId, ...fields } = input
    if (id === null) {
      const location = this.config.locations.find((l) => l.id === locationId)
      if (!location) return null
      const created = { ...fields, id: `studio-${++this.counter}`, rooms: [] }
      location.studios.push(created)
      return created.id
    }
    const studio = this.studios().find((s) => s.id === id)
    if (!studio) return null
    Object.assign(studio, fields)
    return id
  }

  async deleteStudio(tenantId: string, id: string): Promise<boolean> {
    for (const location of this.config.locations) {
      const index = location.studios.findIndex((s) => this.owns(tenantId) && s.id === id)
      if (index >= 0) {
        location.studios.splice(index, 1)
        return true
      }
    }
    return false
  }

  async saveRoom(tenantId: string, id: string | null, input: RoomInput): Promise<string | null> {
    if (!this.owns(tenantId)) return null
    if (id === null) {
      const studio = this.studios().find((s) => s.id === input.studioId)
      if (!studio) return null
      const created = {
        id: `room-${++this.counter}`,
        name: input.name,
        priority: input.priority,
        calendarSource: null,
      }
      studio.rooms.push(created)
      return created.id
    }
    const room = this.studios()
      .flatMap((s) => s.rooms)
      .find((r) => r.id === id)
    if (!room) return null
    Object.assign(room, { name: input.name, priority: input.priority })
    return id
  }

  async deleteRoom(tenantId: string, id: string): Promise<boolean> {
    for (const studio of this.studios()) {
      const index = studio.rooms.findIndex((r) => this.owns(tenantId) && r.id === id)
      if (index >= 0) {
        studio.rooms.splice(index, 1)
        return true
      }
    }
    return false
  }

  async saveOffer(tenantId: string, id: string | null, input: OfferInput): Promise<string | null> {
    if (!this.owns(tenantId)) return null
    if (id === null) {
      const created = {
        ...input,
        id: `offer-${++this.counter}`,
        slug: offerSlug(
          input.name,
          this.config.offers.map((o) => o.slug),
        ),
        currency: 'CHF',
      }
      this.config.offers.push(created)
      return created.id
    }
    const offer = this.config.offers.find((o) => o.id === id)
    if (!offer) return null
    Object.assign(offer, input)
    return id
  }
}
