import type { OpeningHours } from '@studio-booking/core'
import { sql } from 'drizzle-orm'
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import type { Translations } from '../i18n/locale'

/*
 * Every table carries `tenant_id` (Pflichtenheft, section 13). For now there is one tenant;
 * every query must still filter by tenant so the service can grow into a SaaS.
 * Money is stored in Rappen (integer), instants as `timestamptz`.
 */

export const locationStatus = pgEnum('location_status', ['active', 'in_preparation'])
export const bookingSystem = pgEnum('booking_system', ['ptminder', 'kenko', 'other'])
export const calendarSourceRole = pgEnum('calendar_source_role', [
  'room', // occupancy or release windows of a studio room
  'own_availability', // «Verfügbar» calendar of the trainer for one location
  'own_blocked', // «Blockiert» calendar of the trainer, applies everywhere
])
export const calendarSourceType = pgEnum('calendar_source_type', ['google', 'ical'])
export const feedSemantics = pgEnum('feed_semantics', ['busy', 'free'])
export const availabilityMode = pgEnum('availability_mode', ['calendars', 'unless_blocked'])
/**
 * Status model of a request (Pflichtenheft, section 6):
 * angefragt → bestätigt / abgelehnt / Alternative vorgeschlagen / abgelaufen / storniert.
 */
export const requestStatus = pgEnum('request_status', [
  'requested',
  'confirmed',
  'declined',
  'alternative_proposed',
  'expired',
  'cancelled',
])
/** E-mails triggered by a request (Pflichtenheft, section 10). */
export const mailKind = pgEnum('mail_kind', [
  'request_received_customer',
  'request_received_operator',
  'request_confirmed_customer',
  'request_declined_customer',
  'request_expired_customer',
  'alternative_proposed_customer',
  'alternative_accepted_operator',
  'request_cancelled_customer',
  'request_cancelled_operator',
  'invoice_customer',
  'request_expiring_operator',
  'series_confirmed_customer',
])
/** A claim of the payment part: the customer owes the operator, or has paid. */
export const paymentState = pgEnum('payment_state', ['open', 'paid'])
/** Languages of form, e-mails and operator pages (see `src/i18n/locale.ts`). */
export const locale = pgEnum('locale', ['en', 'de'])
/** Who sent a request, as declared by the sender: a person through the form or an AI assistant. */
export const submitter = pgEnum('submitter', ['person', 'assistant', 'operator'])
/** Who cancelled a request. */
export const cancelledBy = pgEnum('cancelled_by', ['customer', 'operator'])
export const mailStatus = pgEnum('mail_status', ['pending', 'sent', 'failed'])

const id = () => uuid('id').primaryKey().defaultRandom()
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()

export const tenants = pgTable(
  'tenants',
  {
    id: id(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('tenants_slug_key').on(t.slug)],
)

const tenantId = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' })

/** Availability rules and settings, one row per tenant. */
export const settings = pgTable('settings', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  timezone: text('timezone').notNull().default('Europe/Zurich'),
  /** `calendars` = available only in the windows of the «available» calendars; `unless_blocked` = always. */
  availabilityMode: availabilityMode('availability_mode').notNull().default('calendars'),
  minLeadMinutes: integer('min_lead_minutes').notNull().default(1440),
  horizonDays: integer('horizon_days').notNull().default(42),
  slotGridMinutes: integer('slot_grid_minutes').notNull().default(30),
  travelBufferMinutes: integer('travel_buffer_minutes').notNull().default(120),
  feedMaxAgeMinutes: integer('feed_max_age_minutes').notNull().default(60),
  /** Whether an open request holds its slot until it expires; otherwise only confirmations block. */
  pendingRequestsBlock: boolean('pending_requests_block').notNull().default(false),
  requestExpiryHours: integer('request_expiry_hours').notNull().default(24),
  /** The operator is reminded this many hours before an open request expires (A6); 0 = never. */
  expiryReminderHours: integer('expiry_reminder_hours').notNull().default(4),
  /** A customer may cancel a confirmed appointment free of charge until this many hours before it. */
  freeCancellationHours: integer('free_cancellation_hours').notNull().default(24),
  /** An appointment of a series is made up for if cancelled at least this many days before it. */
  seriesCancellationDays: integer('series_cancellation_days').notNull().default(7),
  /** Language of the operator's notifications and pages. */
  operatorLocale: locale('operator_locale').notNull().default('en'),
  /** Links shown in the form next to the consent (K6); `null` = no link. */
  privacyUrl: text('privacy_url'),
  termsUrl: text('terms_url'),
  /** Personal data of requests is removed this many days after the appointment or last status change. */
  retentionDays: integer('retention_days').notNull().default(60),
  /** Names the current link of the appointments feed; `null` = no feed. Renewing it revokes the old link. */
  calendarFeedId: text('calendar_feed_id'),
  updatedAt: updatedAt(),
})

export const locations = pgTable(
  'locations',
  {
    id: id(),
    tenantId: tenantId(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    city: text('city').notNull(),
    timezone: text('timezone').notNull().default('Europe/Zurich'),
    status: locationStatus('status').notNull().default('active'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('locations_tenant_slug_key').on(t.tenantId, t.slug)],
)

export const studios = pgTable(
  'studios',
  {
    id: id(),
    tenantId: tenantId(),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    /** Exact address, only shown in the confirmation (K8). */
    address: text('address'),
    /** Approximate location shown with every slot (quarter, walking distance to the station). */
    areaDescription: text('area_description'),
    /** Translations of `areaDescription` per language; the base text is the fallback. */
    areaDescriptionI18n: jsonb('area_description_i18n')
      .$type<Translations>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    bookingSystem: bookingSystem('booking_system').notNull(),
    bookingPortalUrl: text('booking_portal_url'),
    /** Lower number wins when several studios are free. */
    priority: integer('priority').notNull().default(1),
    hourlyRateRappen: integer('hourly_rate_rappen'),
    openingHours: jsonb('opening_hours')
      .$type<OpeningHours[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index('studios_tenant_location_idx').on(t.tenantId, t.locationId)],
)

export const rooms = pgTable(
  'rooms',
  {
    id: id(),
    tenantId: tenantId(),
    studioId: uuid('studio_id')
      .notNull()
      .references(() => studios.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** Lower number wins inside the studio. */
    priority: integer('priority').notNull().default(1),
    equipment: text('equipment'),
    createdAt: createdAt(),
  },
  (t) => [index('rooms_tenant_studio_idx').on(t.tenantId, t.studioId)],
)

export const offers = pgTable(
  'offers',
  {
    id: id(),
    tenantId: tenantId(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    /** Translations of `name` per language; the base text is the fallback. */
    nameI18n: jsonb('name_i18n')
      .$type<Translations>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    durationMinutes: integer('duration_minutes').notNull(),
    priceRappen: integer('price_rappen').notNull(),
    currency: text('currency').notNull().default('CHF'),
    /** Whether the offer can be requested through the form in the lean start. */
    bookable: boolean('bookable').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('offers_tenant_slug_key').on(t.tenantId, t.slug)],
)

export const calendarSources = pgTable(
  'calendar_sources',
  {
    id: id(),
    tenantId: tenantId(),
    role: calendarSourceRole('role').notNull(),
    /** Set for role `room`. */
    roomId: uuid('room_id').references(() => rooms.id, { onDelete: 'cascade' }),
    /** Role `own_availability`: the location the calendar applies to; `null` = all locations. */
    locationId: uuid('location_id').references(() => locations.id, { onDelete: 'cascade' }),
    type: calendarSourceType('type').notNull(),
    /** Google calendar ID or iCal URL. */
    externalRef: text('external_ref').notNull(),
    /** Whether events mean «occupied» or «release window»; only relevant for role `room`. */
    semantics: feedSemantics('semantics').notNull().default('busy'),
    /**
     * Whether doubtful kinds of events count in this calendar. `null` = safe default: they count
     * where events take time away and do not count where events offer time.
     */
    countTentative: boolean('count_tentative'),
    countAllDay: boolean('count_all_day'),
    countFreeMarked: boolean('count_free_marked'),
    countDeclined: boolean('count_declined'),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    lastSyncError: text('last_sync_error'),
    /** Set while the operator has been told that this calendar cannot be read. */
    failureNotifiedAt: timestamp('failure_notified_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('calendar_sources_tenant_role_idx').on(t.tenantId, t.role),
    uniqueIndex('calendar_sources_room_key').on(t.roomId),
  ],
)

export const requests = pgTable(
  'requests',
  {
    id: id(),
    tenantId: tenantId(),
    /** Human-readable request number. */
    reference: text('reference').notNull(),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id, { onDelete: 'restrict' }),
    offerId: uuid('offer_id')
      .notNull()
      .references(() => offers.id, { onDelete: 'restrict' }),
    /** Intended resp. booked studio and room. */
    studioId: uuid('studio_id').references(() => studios.id, { onDelete: 'set null' }),
    roomId: uuid('room_id').references(() => rooms.id, { onDelete: 'set null' }),
    // No separate customer base: contact data belongs to the request.
    // `null` once removed by the retention run (see `personalDataRemovedAt`).
    customerName: text('customer_name'),
    customerEmail: text('customer_email'),
    customerPhone: text('customer_phone'),
    message: text('message'),
    /** Language the customer used; their e-mails are written in it. */
    locale: locale('locale').notNull().default('en'),
    /** Self-declared and not verifiable; shown to the operator. */
    submittedBy: submitter('submitted_by').notNull().default('person'),
    /** Set when the retention run has removed the personal data that is no longer needed. */
    personalDataRemovedAt: timestamp('personal_data_removed_at', { withTimezone: true }),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    durationMinutes: integer('duration_minutes').notNull(),
    status: requestStatus('status').notNull().default('requested'),
    /** End of the provisional hold while the request is open. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    /** Set when the operator was reminded of the current deadline; reset with a new deadline. */
    expiryReminderSentAt: timestamp('expiry_reminder_sent_at', { withTimezone: true }),
    // The agreed price. Whether and how it is paid is kept by the payment part (`payments`).
    amountRappen: integer('amount_rappen').notNull(),
    currency: text('currency').notNull().default('CHF'),
    /** Set when the request was cancelled. */
    cancelledBy: cancelledBy('cancelled_by'),
    /** The customer cancelled too late: the full amount stays due (Pflichtenheft, 11.3). */
    cancellationFee: boolean('cancellation_fee').notNull().default(false),
    /**
     * Appointments booked and billed together (a series) share this value: the id of the
     * series' first request, which also carries the claim of the payment part.
     */
    seriesId: uuid('series_id'),
    /** Booked later to make up for a cancelled appointment of the series; not billed again. */
    seriesReplacement: boolean('series_replacement').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('requests_tenant_reference_key').on(t.tenantId, t.reference),
    index('requests_tenant_status_starts_idx').on(t.tenantId, t.status, t.startsAt),
    index('requests_tenant_series_idx').on(t.tenantId, t.seriesId),
  ],
)

/**
 * Alternative times the operator proposed for a request (status `alternative_proposed`);
 * the customer accepts one of them through their link (Pflichtenheft, section 6).
 */
export const requestProposals = pgTable(
  'request_proposals',
  {
    id: id(),
    tenantId: tenantId(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => requests.id, { onDelete: 'cascade' }),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id, { onDelete: 'restrict' }),
    studioId: uuid('studio_id').references(() => studios.id, { onDelete: 'set null' }),
    roomId: uuid('room_id').references(() => rooms.id, { onDelete: 'set null' }),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('request_proposals_tenant_request_idx').on(t.tenantId, t.requestId)],
)

/** Log of all status changes (Pflichtenheft, section 12, «Betrieb»). */
export const requestEvents = pgTable(
  'request_events',
  {
    id: id(),
    tenantId: tenantId(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => requests.id, { onDelete: 'cascade' }),
    fromStatus: requestStatus('from_status'),
    toStatus: requestStatus('to_status').notNull(),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [index('request_events_tenant_request_idx').on(t.tenantId, t.requestId)],
)

/**
 * E-mails still to be sent. A row is written in the same transaction as the status change that
 * triggers it, so no e-mail is lost if sending fails; the text is rendered when it is sent, so
 * the outbox itself holds no personal data.
 */
export const mailOutbox = pgTable(
  'mail_outbox',
  {
    id: id(),
    tenantId: tenantId(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => requests.id, { onDelete: 'cascade' }),
    kind: mailKind('kind').notNull(),
    status: mailStatus('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull(),
    /** Short technical reason of the last failure; never an address or message text. */
    lastError: text('last_error'),
    createdAt: createdAt(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (t) => [index('mail_outbox_tenant_status_next_idx').on(t.tenantId, t.status, t.nextAttemptAt)],
)

/**
 * The payment part's own storage: one claim per request that the customer pays to the operator
 * (none while nothing is owed or the studio charges). Kept apart from `requests` on purpose –
 * the booking part does not read it.
 */
export const payments = pgTable(
  'payments',
  {
    id: id(),
    tenantId: tenantId(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => requests.id, { onDelete: 'cascade' }),
    status: paymentState('status').notNull().default('open'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    // Address for the invoice, entered by the customer after the confirmation if they want one;
    // removed together with the contact data of the request.
    billingStreet: text('billing_street'),
    billingPostalCode: text('billing_postal_code'),
    billingCity: text('billing_city'),
    billingCountry: text('billing_country'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('payments_request_key').on(t.requestId)],
)

/**
 * Settings of the payment part, one row per tenant: who is paid (payee of the QR-bill, VAT) and
 * which studios charge their customers themselves. Not read by the booking part.
 */
export const paymentSettings = pgTable(
  'payment_settings',
  {
    id: id(),
    tenantId: tenantId(),
    // Without name, IBAN, postal code and city no bill is created.
    payeeName: text('payee_name'),
    /** IBAN or QR-IBAN of a Swiss or Liechtenstein account. */
    payeeIban: text('payee_iban'),
    payeeStreet: text('payee_street'),
    payeeBuildingNumber: text('payee_building_number'),
    payeePostalCode: text('payee_postal_code'),
    payeeCity: text('payee_city'),
    payeeCountry: text('payee_country').notNull().default('CH'),
    /** VAT number as printed on the bill, e.g. `CHE-123.456.789 MWST`; `null` = not liable. */
    vatNumber: text('vat_number'),
    /** VAT rate contained in the prices, in hundredths of a percent (810 = 8.1 %). */
    vatRateBasisPoints: integer('vat_rate_basis_points'),
    /** IDs of studios that bill the customer themselves. */
    studiosCollecting: jsonb('studios_collecting')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('payment_settings_tenant_key').on(t.tenantId)],
)
