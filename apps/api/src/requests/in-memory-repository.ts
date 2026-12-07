import type { Commitment, EpochMs, Interval } from '@studio-booking/core'
import type { MailOutbox, OutboxRecord } from '../mail/outbox'
import { toCommitment } from './repository'
import type {
  ChangeStatusResult,
  ConflictGuard,
  CreateRequestResult,
  MailKind,
  NewRequest,
  RequestRecord,
  RequestStatus,
  RequestsRepository,
  RetentionResult,
  StatusChange,
} from './repository'

export interface RequestEventRecord {
  requestId: string
  fromStatus: RequestStatus | null
  toStatus: RequestStatus
  note: string | null
  at: EpochMs
}

/** Requests kept in memory – for tests. Mirrors the checks of the Postgres implementation. */
export class InMemoryRequestsRepository implements RequestsRepository, MailOutbox {
  readonly requests: RequestRecord[] = []
  readonly events: RequestEventRecord[] = []
  readonly outbox: OutboxRecord[] = []
  private nextId = 1
  /** Time of the last status change per request (`updated_at` in Postgres). */
  private readonly lastChange = new Map<string, EpochMs>()

  /** Open requests and confirmed appointments overlapping `range`. */
  commitments(tenantId: string, range: Interval, excludeId?: string): Commitment[] {
    return this.requests
      .filter(
        (r) =>
          r.tenantId === tenantId &&
          r.id !== excludeId &&
          r.endsAt > range.start &&
          r.startsAt < range.end,
      )
      .map(toCommitment)
      .filter((c): c is Commitment => c !== null)
  }

  private passes(tenantId: string, guard: ConflictGuard | null | undefined, excludeId?: string) {
    return !guard || guard.isFree(this.commitments(tenantId, guard.range, excludeId))
  }

  private enqueue(request: RequestRecord, kinds: MailKind[] | undefined, at: EpochMs): void {
    for (const kind of kinds ?? []) {
      this.outbox.push({
        id: `mail-${this.outbox.length + 1}`,
        tenantId: request.tenantId,
        requestId: request.id,
        kind,
        status: 'pending',
        attempts: 0,
        nextAttemptAt: at,
        lastError: null,
      })
    }
  }

  async listDue(tenantId: string, now: EpochMs, limit: number): Promise<OutboxRecord[]> {
    return this.outbox
      .filter((m) => m.tenantId === tenantId && m.status === 'pending' && m.nextAttemptAt <= now)
      .slice(0, limit)
      .map((m) => ({ ...m }))
  }

  async markSent(tenantId: string, id: string): Promise<void> {
    const mail = this.outbox.find((m) => m.tenantId === tenantId && m.id === id)
    if (mail) mail.status = 'sent'
  }

  async markFailed(
    tenantId: string,
    id: string,
    error: string,
    retryAt: EpochMs | null,
  ): Promise<void> {
    const mail = this.outbox.find((m) => m.tenantId === tenantId && m.id === id)
    if (!mail) return
    mail.attempts++
    mail.lastError = error
    if (retryAt === null) mail.status = 'failed'
    else mail.nextAttemptAt = retryAt
  }

  async lastStatusNote(tenantId: string, id: string): Promise<string | null> {
    const request = this.requests.find((r) => r.tenantId === tenantId && r.id === id)
    if (!request) return null
    return this.events.filter((e) => e.requestId === id).at(-1)?.note ?? null
  }

  async findOpenDuplicate(
    tenantId: string,
    key: { locationId: string; offerId: string; startsAt: EpochMs; customerEmail: string },
  ): Promise<RequestRecord | null> {
    return (
      this.requests.find(
        (r) =>
          r.tenantId === tenantId &&
          r.status === 'requested' &&
          r.locationId === key.locationId &&
          r.offerId === key.offerId &&
          r.startsAt === key.startsAt &&
          r.customerEmail?.toLowerCase() === key.customerEmail.toLowerCase(),
      ) ?? null
    )
  }

  async createRequest(
    request: NewRequest,
    guard: ConflictGuard | null,
    notify?: MailKind[],
  ): Promise<CreateRequestResult> {
    if (!this.passes(request.tenantId, guard)) return { ok: false, reason: 'conflict' }
    if (
      this.requests.some(
        (r) => r.tenantId === request.tenantId && r.reference === request.reference,
      )
    ) {
      return { ok: false, reason: 'duplicate_reference' }
    }
    const stored: RequestRecord = {
      ...request,
      id: `request-${this.nextId++}`,
      status: 'requested',
      personalDataRemovedAt: null,
    }
    this.lastChange.set(stored.id, request.createdAt)
    this.requests.push(stored)
    this.enqueue(stored, notify, request.createdAt)
    this.events.push({
      requestId: stored.id,
      fromStatus: null,
      toStatus: 'requested',
      note: null,
      at: request.createdAt,
    })
    return { ok: true, request: { ...stored } }
  }

  async findRequest(tenantId: string, id: string): Promise<RequestRecord | null> {
    const found = this.requests.find((r) => r.tenantId === tenantId && r.id === id)
    return found ? { ...found } : null
  }

  async changeStatus(
    tenantId: string,
    id: string,
    change: StatusChange,
  ): Promise<ChangeStatusResult> {
    const request = this.requests.find((r) => r.tenantId === tenantId && r.id === id)
    if (!request) return { ok: false, reason: 'not_found' }
    if (request.status !== change.from) return { ok: false, reason: 'wrong_status' }
    if (!this.passes(tenantId, change.guard, id)) return { ok: false, reason: 'conflict' }
    request.status = change.to
    this.lastChange.set(id, change.at)
    this.enqueue(request, change.notify, change.at)
    this.events.push({
      requestId: id,
      fromStatus: change.from,
      toStatus: change.to,
      note: change.note ?? null,
      at: change.at,
    })
    return { ok: true, request: { ...request } }
  }

  async expireOpenRequests(
    tenantId: string,
    now: EpochMs,
    notify?: MailKind[],
  ): Promise<RequestRecord[]> {
    const due = this.requests.filter(
      (r) =>
        r.tenantId === tenantId &&
        r.status === 'requested' &&
        r.expiresAt !== null &&
        r.expiresAt <= now,
    )
    for (const request of due) {
      request.status = 'expired'
      this.lastChange.set(request.id, now)
      this.enqueue(request, notify, now)
      this.events.push({
        requestId: request.id,
        fromStatus: 'requested',
        toStatus: 'expired',
        note: null,
        at: now,
      })
    }
    return due.map((r) => ({ ...r }))
  }

  async markPaid(tenantId: string, id: string, at: EpochMs): Promise<RequestRecord | null> {
    const request = this.requests.find((r) => r.tenantId === tenantId && r.id === id)
    if (!request || request.status !== 'confirmed' || request.paymentStatus !== 'open') return null
    request.paymentStatus = 'paid'
    this.lastChange.set(id, at)
    return { ...request }
  }

  async removePersonalData(
    tenantId: string,
    cutoff: EpochMs,
    now: EpochMs,
  ): Promise<RetentionResult> {
    const result: RetentionResult = { appointments: 0, anonymized: 0 }
    for (const request of this.requests) {
      if (request.tenantId !== tenantId || request.personalDataRemovedAt !== null) continue
      if (request.status === 'confirmed') {
        if (request.endsAt > cutoff || request.paymentStatus === 'open') continue
        result.appointments++
      } else if (['declined', 'expired', 'cancelled'].includes(request.status)) {
        if ((this.lastChange.get(request.id) ?? request.createdAt) > cutoff) continue
        request.customerName = null
        for (const event of this.events) {
          if (event.requestId === request.id) event.note = null
        }
        result.anonymized++
      } else {
        continue
      }
      request.customerEmail = null
      request.customerPhone = null
      request.message = null
      request.personalDataRemovedAt = now
    }
    return result
  }
}
