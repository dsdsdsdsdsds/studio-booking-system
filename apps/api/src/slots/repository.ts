import type { AvailabilitySettings, Commitment, Interval, OpeningHours } from '@studio-booking/core'
import type { CalendarSource } from '../calendar/provider'
import type { Locale, Translations } from '../i18n/locale'

export interface OfferConfig {
  id: string
  slug: string
  name: string
  /** Translations of `name`; the base name is the fallback. */
  nameI18n: Translations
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
  bookingSystem: 'ptminder' | 'kenko' | 'other'
  priority: number
  /** Approximate location shown before the confirmation (K8); never the address. */
  areaDescription: string | null
  areaDescriptionI18n: Translations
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

/** Account and address printed on the QR-bill. */
export interface PayeeConfig {
  name: string
  /** IBAN or QR-IBAN, as entered (validated when a bill is created). */
  iban: string
  street: string | null
  buildingNumber: string | null
  postalCode: string
  city: string
  /** Two-letter country code. */
  country: string
  /** VAT number and the rate contained in the prices (810 = 8.1 %); both or neither. */
  vat: { number: string; rateBasisPoints: number } | null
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
  /** A customer may cancel free of charge until this many hours before the appointment. */
  freeCancellationHours: number
  /** The operator is reminded this many hours before an open request expires; 0 = never. */
  expiryReminderHours: number
  /** Language of the operator's notifications and pages. */
  operatorLocale: Locale
  /** Links shown in the form next to the consent (K6). */
  privacyUrl: string | null
  termsUrl: string | null
  /** Who receives direct payments; `null` = not set up, no QR-bill is created. */
  payee: PayeeConfig | null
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
  loadCommitments(
    tenantId: string,
    range: Interval,
    /** Leaves out one request (and its proposals), e.g. the one being moved to another time. */
    excludeRequestId?: string,
  ): Promise<Commitment[]>
}
