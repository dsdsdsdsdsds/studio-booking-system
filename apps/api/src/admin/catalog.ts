import type { OpeningHours } from '@studio-booking/core'
import type { Translations } from '../i18n/locale'
import type { StudioConfig } from '../slots/repository'

/** What the operator can change about a location. Slug and time zone stay as set up. */
export interface LocationInput {
  name: string
  status: 'active' | 'in_preparation'
}

export interface StudioInput {
  /** Only used when the studio is created; a studio does not move to another location. */
  locationId: string
  name: string
  address: string | null
  areaDescription: string | null
  areaDescriptionI18n: Translations
  bookingSystem: StudioConfig['bookingSystem']
  bookingPortalUrl: string | null
  priority: number
  openingHours: OpeningHours[]
  paymentRoute: StudioConfig['paymentRoute']
}

export interface RoomInput {
  /** Only used when the room is created. */
  studioId: string
  name: string
  priority: number
}

export interface OfferInput {
  name: string
  nameI18n: Translations
  durationMinutes: number
  priceRappen: number
  bookable: boolean
}

/**
 * Studios, rooms and offers as the operator maintains them (Pflichtenheft A7). Every method is
 * scoped to one tenant; `save…` with `id = null` creates and returns the new ID, otherwise it
 * returns `null` if the entry does not exist.
 */
export interface CatalogRepository {
  updateLocation(tenantId: string, id: string, input: LocationInput): Promise<boolean>
  saveStudio(tenantId: string, id: string | null, input: StudioInput): Promise<string | null>
  /** Removes the studio with its rooms and their calendars; requests keep their data. */
  deleteStudio(tenantId: string, id: string): Promise<boolean>
  saveRoom(tenantId: string, id: string | null, input: RoomInput): Promise<string | null>
  /** Removes the room and its calendar. */
  deleteRoom(tenantId: string, id: string): Promise<boolean>
  /** A new offer gets a slug derived from its name; offers are never deleted, only switched off. */
  saveOffer(tenantId: string, id: string | null, input: OfferInput): Promise<string | null>
}

/** `Reformer intensiv (60')` → `reformer-intensiv-60`; unique among `taken`. */
export function offerSlug(name: string, taken: readonly string[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/ä/g, 'ae')
      .replace(/ö/g, 'oe')
      .replace(/ü/g, 'ue')
      .replace(/ß/g, 'ss')
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'offer'
  let slug = base
  for (let n = 2; taken.includes(slug); n++) slug = `${base}-${n}`
  return slug
}
