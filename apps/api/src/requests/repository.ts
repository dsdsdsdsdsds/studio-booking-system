import type { Commitment, EpochMs, Interval } from '@studio-booking/core'
import type { Locale } from '../i18n/locale'

export type RequestStatus =
  'requested' | 'confirmed' | 'declined' | 'alternative_proposed' | 'expired' | 'cancelled'

/** E-mails triggered by a request; queued together with the change that triggers them. */
export type MailKind =
  | 'request_received_customer'
  | 'request_received_operator'
  | 'request_confirmed_customer'
  | 'request_declined_customer'
  | 'request_expired_customer'
  | 'alternative_proposed_customer'
  | 'alternative_accepted_operator'
  | 'request_cancelled_customer'
  | 'request_cancelled_operator'
  | 'invoice_customer'
  | 'request_expiring_operator'
  | 'series_confirmed_customer'

/** A stored request. Contact data belongs to the request; there is no customer base. */
export interface RequestRecord {
  id: string
  tenantId: string
  /** Human-readable request number. */
  reference: string
  locationId: string
  offerId: string
  /** Intended studio and room at the time of the request. */
  studioId: string | null
  roomId: string | null
  /** Contact data is `null` once the retention run has removed it. */
  customerName: string | null
  customerEmail: string | null
  customerPhone: string | null
  message: string | null
  /** Language the customer used; their e-mails are written in it. */
  locale: Locale
  /**
   * Who sent the request: the customer or an assistant (as declared by the sender, not
   * verifiable), or the operator, who entered the appointment for the customer herself.
   */
  submittedBy: 'person' | 'assistant' | 'operator'
  personalDataRemovedAt: EpochMs | null
  startsAt: EpochMs
  endsAt: EpochMs
  durationMinutes: number
  status: RequestStatus
  /** Answer deadline while the request is open. */
  expiresAt: EpochMs | null
  amountRappen: number
  currency: string
  /** Who cancelled the request; `null` unless it is cancelled. */
  cancelledBy: 'customer' | 'operator' | null
  /** The customer cancelled too late: the full amount stays due. */
  cancellationFee: boolean
  /**
   * Appointments booked and billed together (a series) share this: the id of the series'
   * first request. `null` for a single request.
   */
  seriesId: string | null
  /** Booked later to make up for a cancelled appointment of the series; not billed again. */
  seriesReplacement: boolean
  createdAt: EpochMs
}

/** A time at which a request could take place: the requested one or a proposed alternative. */
export interface RequestSlot {
  locationId: string
  studioId: string | null
  roomId: string | null
  startsAt: EpochMs
  endsAt: EpochMs
}

/** An alternative proposed by the operator. */
export interface ProposalRecord extends RequestSlot {
  id: string
}

export type NewRequest = Omit<
  RequestRecord,
  | 'id'
  | 'status'
  | 'customerName'
  | 'customerEmail'
  | 'customerPhone'
  | 'personalDataRemovedAt'
  | 'cancelledBy'
  | 'cancellationFee'
> & { customerName: string; customerEmail: string; customerPhone: string | null }

export interface RetentionResult {
  /** Past appointments reduced to the chronicle (name kept, contact data and message removed). */
  appointments: number
  /** Requests that never became an appointment, now without any personal data. */
  anonymized: number
  /** All requests processed in this run, so that other parts can drop what they keep for them. */
  requestIds: string[]
}

/**
 * Check that must hold at the moment of writing. The repository loads the commitments
 * overlapping `range` and calls `isFree` inside the same transaction, serialised per tenant,
 * so that two simultaneous writes cannot both pass (Pflichtenheft, section 12, «Parallelität»).
 */
export interface ConflictGuard {
  range: Interval
  isFree: (commitments: Commitment[]) => boolean
}

export type CreateRequestResult =
  { ok: true; request: RequestRecord } | { ok: false; reason: 'conflict' | 'duplicate_reference' }

export interface StatusChange {
  from: RequestStatus
  to: RequestStatus
  at: EpochMs
  note?: string
  /** Commitments are loaded without the request itself. */
  guard?: ConflictGuard
  /** E-mails to queue together with the change. */
  notify?: MailKind[]
  /** New answer deadline. */
  expiresAt?: EpochMs | null
  /** Moves the request to another time (an accepted alternative). */
  slot?: RequestSlot
  /** Replaces the proposed alternatives (`[]` removes them). */
  proposals?: RequestSlot[]
  cancellation?: { by: 'customer' | 'operator'; fee: boolean }
}

export type ChangeStatusResult =
  | { ok: true; request: RequestRecord }
  | { ok: false; reason: 'not_found' | 'wrong_status' | 'conflict' }

/** Storage of requests. Every method is scoped to one tenant. */
export interface RequestsRepository {
  /** An open request of the same customer (e-mail, case-insensitive) for the same appointment. */
  findOpenDuplicate(
    tenantId: string,
    key: { locationId: string; offerId: string; startsAt: EpochMs; customerEmail: string },
  ): Promise<RequestRecord | null>
  /** Stores the request with status `requested` and logs the status. */
  createRequest(
    request: NewRequest,
    guard: ConflictGuard | null,
    notify?: MailKind[],
  ): Promise<CreateRequestResult>
  findRequest(tenantId: string, id: string): Promise<RequestRecord | null>
  /**
   * What the operator has on her plate: requests waiting for her or for the customer, and
   * confirmed appointments that have not ended yet – plus the requests named in `alsoIds`
   * (e.g. past appointments still to be paid). Earliest appointment first.
   */
  listCurrent(tenantId: string, now: EpochMs, alsoIds: readonly string[]): Promise<RequestRecord[]>
  /** Confirmed appointments that end after `from`, earliest first (for the appointments feed). */
  listConfirmed(tenantId: string, from: EpochMs): Promise<RequestRecord[]>
  /** Makes these requests one series, named after its first request `leadId`. */
  formSeries(tenantId: string, leadId: string, ids: readonly string[]): Promise<void>
  /** Series with an appointment that was cancelled without being forfeited. */
  seriesWithCancellations(tenantId: string): Promise<string[]>
  /** All requests of a series, earliest appointment first. */
  listSeries(tenantId: string, seriesId: string): Promise<RequestRecord[]>
  /** Changes the status if it is still `change.from`, and logs the change. */
  changeStatus(tenantId: string, id: string, change: StatusChange): Promise<ChangeStatusResult>
  /** Alternatives proposed for a request, earliest first. */
  listProposals(tenantId: string, id: string): Promise<ProposalRecord[]>
  /**
   * Sets requests whose deadline has passed to `expired` (open requests waiting for the
   * operator, and proposals waiting for the customer); returns them.
   */
  expireOpenRequests(tenantId: string, now: EpochMs, notify?: MailKind[]): Promise<RequestRecord[]>
  /**
   * Open requests waiting for the operator whose deadline lies between `now` and `before` and
   * that have not been reminded of yet; marks them, so that each deadline is reminded of once.
   */
  remindExpiring(
    tenantId: string,
    now: EpochMs,
    before: EpochMs,
    notify?: MailKind[],
  ): Promise<RequestRecord[]>
  /** The most recent status change: where it came from and its note (e.g. a message). */
  lastStatusChange(
    tenantId: string,
    id: string,
  ): Promise<{ fromStatus: RequestStatus | null; note: string | null } | null>
  /** Queues e-mails for a request without changing it; `false` if it does not exist. */
  queueMail(tenantId: string, id: string, kinds: MailKind[], at: EpochMs): Promise<boolean>
  /**
   * Removes personal data that is no longer needed (decision of 2026-12-07):
   * - confirmed appointments that ended before `cutoff` keep only the name: e-mail, phone and
   *   message are removed;
   * - declined, expired and cancelled requests last changed before `cutoff` lose all personal
   *   data, including notes in the status log.
   * Requests listed in `keep` are left alone (the payment part still needs to reach the
   * customer: an open payment). Proposed alternatives of anonymised requests are removed as
   * well. Every request is processed once.
   */
  removePersonalData(
    tenantId: string,
    cutoff: EpochMs,
    now: EpochMs,
    keep: readonly string[],
  ): Promise<RetentionResult>
}

/** How a request occupies the trainer, if at all. */
export function toCommitment(request: RequestRecord): Commitment | null {
  const base = { locationId: request.locationId, start: request.startsAt, end: request.endsAt }
  if (request.status === 'confirmed') return { ...base, kind: 'confirmed' }
  if (request.status !== 'requested') return null
  // An open request without an expiry time counts until it is processed.
  return request.expiresAt === null
    ? { ...base, kind: 'pending' }
    : { ...base, kind: 'pending', expiresAt: request.expiresAt }
}
