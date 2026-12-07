import type { AvailabilityMode, EpochMs, FeedSemantics } from '@studio-booking/core'
import type { CalendarEventOptions, CalendarSourceRole } from '../calendar/provider'
import type { Locale } from '../i18n/locale'

/** What the operator can change on the settings pages (one row of `settings`). */
export interface AdminSettings {
  operatorLocale: Locale
  privacyUrl: string | null
  termsUrl: string | null
  availabilityMode: AvailabilityMode
  pendingRequestsBlock: boolean
  minLeadMinutes: number
  horizonDays: number
  travelBufferMinutes: number
  requestExpiryHours: number
  expiryReminderHours: number
  freeCancellationHours: number
  payeeName: string | null
  payeeIban: string | null
  payeeStreet: string | null
  payeeBuildingNumber: string | null
  payeePostalCode: string | null
  payeeCity: string | null
  payeeCountry: string
  vatNumber: string | null
  vatRateBasisPoints: number | null
}

/** A calendar as the operator manages it, with its sync status (A8). */
export interface AdminCalendarSource {
  id: string
  role: CalendarSourceRole
  /** Set for role `room`. */
  roomId: string | null
  /** Role `own_availability`: the location it applies to; `null` = all locations. */
  locationId: string | null
  type: 'google' | 'ical'
  /** Google calendar ID or iCal URL. A secret: shown shortened, never logged. */
  externalRef: string
  semantics: FeedSemantics
  options: CalendarEventOptions
  lastSyncedAt: EpochMs | null
  lastSyncError: string | null
  /** Set while the operator has been told that this calendar cannot be read. */
  failureNotifiedAt: EpochMs | null
}

export type CalendarSourceInput = Pick<
  AdminCalendarSource,
  'role' | 'roomId' | 'locationId' | 'type' | 'semantics' | 'options'
> & {
  /** `null` when editing = keep the stored one. */
  externalRef: string | null
}

export type SaveCalendarResult =
  { ok: true; id: string } | { ok: false; reason: 'not_found' | 'room_taken' }

/** Storage behind the settings pages. Every method is scoped to one tenant. */
export interface AdminRepository {
  getSettings(tenantId: string): Promise<AdminSettings | null>
  updateSettings(tenantId: string, changes: Partial<AdminSettings>, at: EpochMs): Promise<void>
  listCalendarSources(tenantId: string): Promise<AdminCalendarSource[]>
  /** Creates (`id = null`) or changes a calendar. A room has at most one calendar. */
  saveCalendarSource(
    tenantId: string,
    id: string | null,
    input: CalendarSourceInput,
  ): Promise<SaveCalendarResult>
  deleteCalendarSource(tenantId: string, id: string): Promise<boolean>
  /** Remembers (`at`) or forgets (`null`) that the operator was told about unreadable calendars. */
  setFailureNotified(tenantId: string, ids: string[], at: EpochMs | null): Promise<void>
}
