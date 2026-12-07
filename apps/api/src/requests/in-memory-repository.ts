import type { Commitment, EpochMs, Interval } from '@studio-booking/core'
import type { MailOutbox, OutboxRecord } from '../mail/outbox'
import { toCommitment } from './repository'
import type {
  ChangeStatusResult,
  ConflictGuard,
  CreateRequestResult,
  MailKind,
  NewRequest,
  ProposalRecord,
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
  /** Requests whose current deadline the operator has been reminded of. */
  private readonly reminded = new Set<string>()
  private nextId = 1
  private nextProposalId = 1
  private readonly proposals = new Map<string, ProposalRecord[]>()
  /** Time of the last status change per request (`updated_at` in Postgres). */
  private readonly lastChange = new Map<string, EpochMs>()

  /**
   * Open requests, proposed alternatives (both «pending») and confirmed appointments
   * overlapping `range`.
   */
  commitments(tenantId: string, range: Interval, excludeId?: string): Commitment[] {
    const mine = this.requests.filter((r) => r.tenantId === tenantId && r.id !== excludeId)
    const overlaps = (slot: { startsAt: EpochMs; endsAt: EpochMs }) =>
      slot.endsAt > range.start && slot.startsAt < range.end
    const proposed = mine
      .filter((r) => r.status === 'alternative_proposed')
      .flatMap((r) =>
        (this.proposals.get(r.id) ?? []).filter(overlaps).map((slot): Commitment => ({
          locationId: slot.locationId,
          start: slot.startsAt,
          end: slot.endsAt,
          kind: 'pending',
          ...(r.expiresAt === null ? {} : { expiresAt: r.expiresAt }),
        })),
      )
    return mine
      .filter(overlaps)
      .map(toCommitment)
      .filter((c): c is Commitment => c !== null)
      .concat(proposed)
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

  async lastStatusChange(
    tenantId: string,
    id: string,
  ): Promise<{ fromStatus: RequestStatus | null; note: string | null } | null> {
    const request = this.requests.find((r) => r.tenantId === tenantId && r.id === id)
    const event = request ? this.events.filter((e) => e.requestId === id).at(-1) : undefined
    return event ? { fromStatus: event.fromStatus, note: event.note } : null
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
      cancelledBy: null,
      cancellationFee: false,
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

  async listCurrent(
    tenantId: string,
    now: EpochMs,
    alsoIds: readonly string[],
  ): Promise<RequestRecord[]> {
    return this.requests
      .filter(
        (r) =>
          r.tenantId === tenantId &&
          (r.status === 'requested' ||
            r.status === 'alternative_proposed' ||
            (r.status === 'confirmed' && r.endsAt > now) ||
            alsoIds.includes(r.id)),
      )
      .sort((a, b) => a.startsAt - b.startsAt)
      .map((r) => ({ ...r }))
  }

  async listConfirmed(tenantId: string, from: EpochMs): Promise<RequestRecord[]> {
    return this.requests
      .filter((r) => r.tenantId === tenantId && r.status === 'confirmed' && r.endsAt > from)
      .sort((a, b) => a.startsAt - b.startsAt)
      .map((r) => ({ ...r }))
  }

  async formSeries(tenantId: string, leadId: string, ids: readonly string[]): Promise<void> {
    for (const request of this.requests) {
      if (request.tenantId === tenantId && ids.includes(request.id)) request.seriesId = leadId
    }
  }

  async seriesWithCancellations(tenantId: string): Promise<string[]> {
    const ids = this.requests.flatMap((r) =>
      r.tenantId === tenantId && r.seriesId && r.status === 'cancelled' && !r.cancellationFee
        ? [r.seriesId]
        : [],
    )
    return [...new Set(ids)]
  }

  async listSeries(tenantId: string, seriesId: string): Promise<RequestRecord[]> {
    return this.requests
      .filter((r) => r.tenantId === tenantId && r.seriesId === seriesId)
      .sort((a, b) => a.startsAt - b.startsAt)
      .map((r) => ({ ...r }))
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
    if (change.expiresAt !== undefined) {
      request.expiresAt = change.expiresAt
      this.reminded.delete(request.id)
    }
    if (change.slot) Object.assign(request, change.slot)
    if (change.proposals) {
      this.proposals.set(
        id,
        change.proposals.map((slot) => ({ ...slot, id: `proposal-${this.nextProposalId++}` })),
      )
    }
    if (change.cancellation) {
      request.cancelledBy = change.cancellation.by
      request.cancellationFee = change.cancellation.fee
    }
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

  async listProposals(tenantId: string, id: string): Promise<ProposalRecord[]> {
    const request = this.requests.find((r) => r.tenantId === tenantId && r.id === id)
    if (!request) return []
    return [...(this.proposals.get(id) ?? [])]
      .sort((a, b) => a.startsAt - b.startsAt)
      .map((p) => ({ ...p }))
  }

  async expireOpenRequests(
    tenantId: string,
    now: EpochMs,
    notify?: MailKind[],
  ): Promise<RequestRecord[]> {
    const due = this.requests.filter(
      (r) =>
        r.tenantId === tenantId &&
        (r.status === 'requested' || r.status === 'alternative_proposed') &&
        r.expiresAt !== null &&
        r.expiresAt <= now,
    )
    for (const request of due) {
      const fromStatus = request.status
      this.proposals.delete(request.id)
      request.status = 'expired'
      this.lastChange.set(request.id, now)
      this.enqueue(request, notify, now)
      this.events.push({
        requestId: request.id,
        fromStatus,
        toStatus: 'expired',
        note: null,
        at: now,
      })
    }
    return due.map((r) => ({ ...r }))
  }

  async remindExpiring(
    tenantId: string,
    now: EpochMs,
    before: EpochMs,
    notify?: MailKind[],
  ): Promise<RequestRecord[]> {
    const due = this.requests.filter(
      (r) =>
        r.tenantId === tenantId &&
        r.status === 'requested' &&
        r.expiresAt !== null &&
        r.expiresAt > now &&
        r.expiresAt <= before &&
        !this.reminded.has(r.id),
    )
    for (const request of due) {
      this.reminded.add(request.id)
      this.enqueue(request, notify, now)
    }
    return due.map((r) => ({ ...r }))
  }

  async queueMail(tenantId: string, id: string, kinds: MailKind[], at: EpochMs): Promise<boolean> {
    const request = this.requests.find((r) => r.tenantId === tenantId && r.id === id)
    if (!request) return false
    this.enqueue(request, kinds, at)
    return true
  }

  async removePersonalData(
    tenantId: string,
    cutoff: EpochMs,
    now: EpochMs,
    keep: readonly string[],
  ): Promise<RetentionResult> {
    const result: RetentionResult = { appointments: 0, anonymized: 0, requestIds: [] }
    for (const request of this.requests) {
      if (request.tenantId !== tenantId || request.personalDataRemovedAt !== null) continue
      if (keep.includes(request.id)) continue
      if (request.status === 'confirmed') {
        if (request.endsAt > cutoff) continue
        result.appointments++
      } else if (['declined', 'expired', 'cancelled'].includes(request.status)) {
        if ((this.lastChange.get(request.id) ?? request.createdAt) > cutoff) continue
        this.proposals.delete(request.id)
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
      result.requestIds.push(request.id)
    }
    return result
  }
}
