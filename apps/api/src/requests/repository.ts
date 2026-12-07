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

export type PaymentStatus = 'not_applicable' | 'open' | 'paid'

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
  /** Who sent the request, as declared by the sender (not verifiable). */
  submittedBy: 'person' | 'assistant'
  personalDataRemovedAt: EpochMs | null
  startsAt: EpochMs
  endsAt: EpochMs
  durationMinutes: number
  status: RequestStatus
  /** Answer deadline while the request is open. */
  expiresAt: EpochMs | null
  amountRappen: number
  currency: string
  paymentStatus: PaymentStatus
  createdAt: EpochMs
}

export type NewRequest = Omit<
  RequestRecord,
  'id' | 'status' | 'customerName' | 'customerEmail' | 'customerPhone' | 'personalDataRemovedAt'
> & { customerName: string; customerEmail: string; customerPhone: string }

export interface RetentionResult {
  /** Past appointments reduced to the chronicle (name kept, contact data and message removed). */
  appointments: number
  /** Requests that never became an appointment, now without any personal data. */
  anonymized: number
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
  /** Changes the status if it is still `change.from`, and logs the change. */
  changeStatus(tenantId: string, id: string, change: StatusChange): Promise<ChangeStatusResult>
  /** Sets open requests whose deadline has passed to `expired`; returns them. */
  expireOpenRequests(tenantId: string, now: EpochMs, notify?: MailKind[]): Promise<RequestRecord[]>
  /** Note of the most recent status change (e.g. the message given when declining). */
  lastStatusNote(tenantId: string, id: string): Promise<string | null>
  /** Marks a confirmed appointment as paid (only from `open`). */
  markPaid(tenantId: string, id: string, at: EpochMs): Promise<RequestRecord | null>
  /**
   * Removes personal data that is no longer needed (decision of 2026-12-07):
   * - confirmed appointments that ended before `cutoff` and are not awaiting payment keep only
   *   the name: e-mail, phone and message are removed;
   * - declined, expired and cancelled requests last changed before `cutoff` lose all personal
   *   data, including notes in the status log.
   * Every request is processed once.
   */
  removePersonalData(tenantId: string, cutoff: EpochMs, now: EpochMs): Promise<RetentionResult>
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
