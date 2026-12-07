import type { AvailabilitySettings, Commitment, Interval, OpeningHours } from '@studio-booking/core'
import type { CalendarSource } from '../calendar/provider'

export interface OfferConfig {
  id: string
  slug: string
  name: string
  durationMinutes: number
  priceRappen: number
  currency: string
  bookable: boolean
}

export interface RoomConfig {
  id: string
  name: string
  priority: number
  /** `null` = no calendar connected yet; the room counts as occupied. */
  calendarSource: CalendarSource | null
}

export interface StudioConfig {
  id: string
  /** Internal and for the confirmation only – never part of public answers before that (K8). */
  name: string
  /** Exact address; only ever shown in the confirmation (K8). */
  address: string | null
  /** Where the operator books the room herself. */
  bookingPortalUrl: string | null
  priority: number
  /** Approximate location shown before the confirmation (K8); never the address. */
  areaDescription: string | null
  openingHours: OpeningHours[]
  /** `via_studio` = the studio charges the customer; no payment status is kept here. */
  paymentRoute: 'direct' | 'via_studio'
  rooms: RoomConfig[]
}

export interface LocationConfig {
  id: string
  slug: string
  name: string
  timezone: string
  status: 'active' | 'in_preparation'
  studios: StudioConfig[]
  /** «Verfügbar» calendars of the trainer for this location. */
  availabilitySources: CalendarSource[]
}

/** Everything the slot calculation needs to know about one tenant. */
export interface TenantConfig {
  tenantId: string
  /** Name of the business, used to sign e-mails. */
  tenantName: string
  timezone: string
  settings: AvailabilitySettings
  /** An unanswered request expires after this many hours (answer deadline for the customer). */
  requestExpiryHours: number
  /** Personal data of requests is removed after this many days (see `removePersonalData`). */
  retentionDays: number
  offers: OfferConfig[]
  /** In display order. */
  locations: LocationConfig[]
  /** «Blockiert» calendars of the trainer; apply to every location. */
  blockedSources: CalendarSource[]
}

export interface SlotsRepository {
  loadTenantConfig(tenantSlug: string): Promise<TenantConfig | null>
  /**
   * Open requests (with `expiresAt`) and confirmed appointments overlapping `range`,
   * at all locations of the tenant.
   */
  loadCommitments(tenantId: string, range: Interval): Promise<Commitment[]>
}
