import type { EpochMs } from '@studio-booking/core'
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  notInArray,
  or,
  sql,
} from 'drizzle-orm'
import type {
  ChangeStatusResult,
  ConflictGuard,
  CreateRequestResult,
  MailKind,
  NewRequest,
  ProposalRecord,
  RequestRecord,
  RequestsRepository,
  RetentionResult,
  StatusChange,
} from '../requests/repository'
import type { Db } from './client'
import { selectCommitments } from './commitments'
import type { Executor } from './commitments'
import { mailOutbox, requestEvents, requestProposals, requests } from './schema'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const UNIQUE_VIOLATION = '23505'

function toRecord(row: typeof requests.$inferSelect): RequestRecord {
  return {
    id: row.id,
    tenantId: row.tenantId,
    reference: row.reference,
    locationId: row.locationId,
    offerId: row.offerId,
    studioId: row.studioId,
    roomId: row.roomId,
    customerName: row.customerName,
    customerEmail: row.customerEmail,
    customerPhone: row.customerPhone,
    message: row.message,
    locale: row.locale,
    submittedBy: row.submittedBy,
    personalDataRemovedAt: row.personalDataRemovedAt?.getTime() ?? null,
    startsAt: row.startsAt.getTime(),
    endsAt: row.endsAt.getTime(),
    durationMinutes: row.durationMinutes,
    status: row.status,
    expiresAt: row.expiresAt?.getTime() ?? null,
    amountRappen: row.amountRappen,
    currency: row.currency,
    cancelledBy: row.cancelledBy,
    cancellationFee: row.cancellationFee,
    seriesId: row.seriesId,
    seriesReplacement: row.seriesReplacement,
    createdAt: row.createdAt.getTime(),
  }
}

function isReferenceCollision(error: unknown): boolean {
  // Depending on the driver layer the Postgres error is the error itself or its cause.
  const candidates = [error, (error as { cause?: unknown } | null)?.cause]
  return candidates.some((e) => {
    const pg = e as { code?: unknown; constraint_name?: unknown } | null | undefined
    return pg?.code === UNIQUE_VIOLATION && pg.constraint_name === 'requests_tenant_reference_key'
  })
}

/**
 * Serialises guarded writes of one tenant until the end of the transaction, so that the conflict
 * check and the write cannot interleave with another guarded write.
 */
async function lockTenant(tx: Executor, tenantId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${tenantId}, 0))`)
}

async function passes(
  tx: Executor,
  tenantId: string,
  guard: ConflictGuard | null | undefined,
  excludeRequestId?: string,
): Promise<boolean> {
  if (!guard) return true
  await lockTenant(tx, tenantId)
  return guard.isFree(await selectCommitments(tx, tenantId, guard.range, excludeRequestId))
}

async function enqueue(
  tx: Executor,
  tenantId: string,
  requestIds: string[],
  kinds: MailKind[] | undefined,
  at: Date,
): Promise<void> {
  if (!kinds || kinds.length === 0 || requestIds.length === 0) return
  await tx
    .insert(mailOutbox)
    .values(
      requestIds.flatMap((requestId) =>
        kinds.map((kind) => ({ tenantId, requestId, kind, nextAttemptAt: at, createdAt: at })),
      ),
    )
}

/** Requests in Postgres. Every query filters by `tenant_id`. */
export class DrizzleRequestsRepository implements RequestsRepository {
  constructor(private readonly db: Db) {}

  async findOpenDuplicate(
    tenantId: string,
    key: { locationId: string; offerId: string; startsAt: EpochMs; customerEmail: string },
  ): Promise<RequestRecord | null> {
    const [row] = await this.db
      .select()
      .from(requests)
      .where(
        and(
          eq(requests.tenantId, tenantId),
          eq(requests.status, 'requested'),
          eq(requests.locationId, key.locationId),
          eq(requests.offerId, key.offerId),
          eq(requests.startsAt, new Date(key.startsAt)),
          sql`lower(${requests.customerEmail}) = ${key.customerEmail.toLowerCase()}`,
        ),
      )
      .limit(1)
    return row ? toRecord(row) : null
  }

  async createRequest(
    request: NewRequest,
    guard: ConflictGuard | null,
    notify?: MailKind[],
  ): Promise<CreateRequestResult> {
    try {
      return await this.db.transaction(async (tx): Promise<CreateRequestResult> => {
        if (!(await passes(tx, request.tenantId, guard))) return { ok: false, reason: 'conflict' }
        const createdAt = new Date(request.createdAt)
        const [row] = await tx
          .insert(requests)
          .values({
            tenantId: request.tenantId,
            reference: request.reference,
            locationId: request.locationId,
            offerId: request.offerId,
            studioId: request.studioId,
            roomId: request.roomId,
            customerName: request.customerName,
            customerEmail: request.customerEmail,
            customerPhone: request.customerPhone,
            message: request.message,
            locale: request.locale,
            submittedBy: request.submittedBy,
            startsAt: new Date(request.startsAt),
            endsAt: new Date(request.endsAt),
            durationMinutes: request.durationMinutes,
            status: 'requested',
            expiresAt: request.expiresAt === null ? null : new Date(request.expiresAt),
            amountRappen: request.amountRappen,
            currency: request.currency,
            seriesId: request.seriesId,
            seriesReplacement: request.seriesReplacement,
            createdAt,
            updatedAt: createdAt,
          })
          .returning()
        if (!row) throw new Error('Insert returned no row')
        await tx.insert(requestEvents).values({
          tenantId: request.tenantId,
          requestId: row.id,
          fromStatus: null,
          toStatus: 'requested',
          createdAt,
        })
        await enqueue(tx, request.tenantId, [row.id], notify, createdAt)
        return { ok: true, request: toRecord(row) }
      })
    } catch (error) {
      if (isReferenceCollision(error)) return { ok: false, reason: 'duplicate_reference' }
      throw error
    }
  }

  async listCurrent(
    tenantId: string,
    now: EpochMs,
    alsoIds: readonly string[],
  ): Promise<RequestRecord[]> {
    const also = alsoIds.filter((id) => UUID.test(id))
    const rows = await this.db
      .select()
      .from(requests)
      .where(
        and(
          eq(requests.tenantId, tenantId),
          or(
            inArray(requests.status, ['requested', 'alternative_proposed']),
            and(eq(requests.status, 'confirmed'), gt(requests.endsAt, new Date(now))),
            ...(also.length > 0 ? [inArray(requests.id, also)] : []),
          ),
        ),
      )
      .orderBy(asc(requests.startsAt), asc(requests.id))
    return rows.map(toRecord)
  }

  async listConfirmed(tenantId: string, from: EpochMs): Promise<RequestRecord[]> {
    const rows = await this.db
      .select()
      .from(requests)
      .where(
        and(
          eq(requests.tenantId, tenantId),
          eq(requests.status, 'confirmed'),
          gt(requests.endsAt, new Date(from)),
        ),
      )
      .orderBy(asc(requests.startsAt), asc(requests.id))
    return rows.map(toRecord)
  }

  async formSeries(tenantId: string, leadId: string, ids: readonly string[]): Promise<void> {
    const valid = ids.filter((id) => UUID.test(id))
    if (!UUID.test(leadId) || valid.length === 0) return
    await this.db
      .update(requests)
      .set({ seriesId: leadId })
      .where(and(eq(requests.tenantId, tenantId), inArray(requests.id, valid)))
  }

  async seriesWithCancellations(tenantId: string): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ seriesId: requests.seriesId })
      .from(requests)
      .where(
        and(
          eq(requests.tenantId, tenantId),
          isNotNull(requests.seriesId),
          eq(requests.status, 'cancelled'),
          eq(requests.cancellationFee, false),
        ),
      )
    return rows.flatMap((row) => (row.seriesId ? [row.seriesId] : []))
  }

  async listSeries(tenantId: string, seriesId: string): Promise<RequestRecord[]> {
    if (!UUID.test(seriesId)) return []
    const rows = await this.db
      .select()
      .from(requests)
      .where(and(eq(requests.tenantId, tenantId), eq(requests.seriesId, seriesId)))
      .orderBy(asc(requests.startsAt), asc(requests.id))
    return rows.map(toRecord)
  }

  async findRequest(tenantId: string, id: string): Promise<RequestRecord | null> {
    if (!UUID.test(id)) return null
    const [row] = await this.db
      .select()
      .from(requests)
      .where(and(eq(requests.tenantId, tenantId), eq(requests.id, id)))
    return row ? toRecord(row) : null
  }

  async changeStatus(
    tenantId: string,
    id: string,
    change: StatusChange,
  ): Promise<ChangeStatusResult> {
    if (!UUID.test(id)) return { ok: false, reason: 'not_found' }
    return this.db.transaction(async (tx): Promise<ChangeStatusResult> => {
      // The tenant lock comes first, so that all guarded writes take their locks in one order.
      if (change.guard) await lockTenant(tx, tenantId)
      const [current] = await tx
        .select({ status: requests.status })
        .from(requests)
        .where(and(eq(requests.tenantId, tenantId), eq(requests.id, id)))
        .for('update')
      if (!current) return { ok: false, reason: 'not_found' }
      if (current.status !== change.from) return { ok: false, reason: 'wrong_status' }
      if (!(await passes(tx, tenantId, change.guard, id))) return { ok: false, reason: 'conflict' }

      const at = new Date(change.at)
      const [row] = await tx
        .update(requests)
        .set({
          status: change.to,
          updatedAt: at,
          ...(change.expiresAt === undefined
            ? {}
            : {
                expiresAt: change.expiresAt === null ? null : new Date(change.expiresAt),
                // A new deadline is reminded of again.
                expiryReminderSentAt: null,
              }),
          ...(change.slot
            ? {
                locationId: change.slot.locationId,
                studioId: change.slot.studioId,
                roomId: change.slot.roomId,
                startsAt: new Date(change.slot.startsAt),
                endsAt: new Date(change.slot.endsAt),
              }
            : {}),
          ...(change.cancellation
            ? { cancelledBy: change.cancellation.by, cancellationFee: change.cancellation.fee }
            : {}),
        })
        .where(and(eq(requests.tenantId, tenantId), eq(requests.id, id)))
        .returning()
      if (!row) throw new Error('Update returned no row')
      if (change.proposals) {
        await tx
          .delete(requestProposals)
          .where(and(eq(requestProposals.tenantId, tenantId), eq(requestProposals.requestId, id)))
        if (change.proposals.length > 0) {
          await tx.insert(requestProposals).values(
            change.proposals.map((slot) => ({
              tenantId,
              requestId: id,
              locationId: slot.locationId,
              studioId: slot.studioId,
              roomId: slot.roomId,
              startsAt: new Date(slot.startsAt),
              endsAt: new Date(slot.endsAt),
              createdAt: at,
            })),
          )
        }
      }
      await tx.insert(requestEvents).values({
        tenantId,
        requestId: id,
        fromStatus: change.from,
        toStatus: change.to,
        note: change.note ?? null,
        createdAt: at,
      })
      await enqueue(tx, tenantId, [id], change.notify, at)
      return { ok: true, request: toRecord(row) }
    })
  }

  async listProposals(tenantId: string, id: string): Promise<ProposalRecord[]> {
    if (!UUID.test(id)) return []
    const rows = await this.db
      .select()
      .from(requestProposals)
      .where(and(eq(requestProposals.tenantId, tenantId), eq(requestProposals.requestId, id)))
      .orderBy(asc(requestProposals.startsAt), asc(requestProposals.id))
    return rows.map((row) => ({
      id: row.id,
      locationId: row.locationId,
      studioId: row.studioId,
      roomId: row.roomId,
      startsAt: row.startsAt.getTime(),
      endsAt: row.endsAt.getTime(),
    }))
  }

  async expireOpenRequests(
    tenantId: string,
    now: EpochMs,
    notify?: MailKind[],
  ): Promise<RequestRecord[]> {
    return this.db.transaction(async (tx) => {
      const at = new Date(now)
      const due = await tx
        .select({ id: requests.id, status: requests.status })
        .from(requests)
        .where(
          and(
            eq(requests.tenantId, tenantId),
            inArray(requests.status, ['requested', 'alternative_proposed']),
            isNotNull(requests.expiresAt),
            lte(requests.expiresAt, at),
          ),
        )
        .for('update')
      if (due.length === 0) return []
      const ids = due.map((row) => row.id)
      const rows = await tx
        .update(requests)
        .set({ status: 'expired', updatedAt: at })
        .where(and(eq(requests.tenantId, tenantId), inArray(requests.id, ids)))
        .returning()
      await tx
        .delete(requestProposals)
        .where(
          and(eq(requestProposals.tenantId, tenantId), inArray(requestProposals.requestId, ids)),
        )
      await tx.insert(requestEvents).values(
        due.map((row) => ({
          tenantId,
          requestId: row.id,
          fromStatus: row.status,
          toStatus: 'expired' as const,
          createdAt: at,
        })),
      )
      await enqueue(tx, tenantId, ids, notify, at)
      return rows.map(toRecord)
    })
  }

  async remindExpiring(
    tenantId: string,
    now: EpochMs,
    before: EpochMs,
    notify?: MailKind[],
  ): Promise<RequestRecord[]> {
    return this.db.transaction(async (tx) => {
      const at = new Date(now)
      // `updated_at` is left untouched: a reminder is not a change of the request.
      const rows = await tx
        .update(requests)
        .set({ expiryReminderSentAt: at })
        .where(
          and(
            eq(requests.tenantId, tenantId),
            eq(requests.status, 'requested'),
            isNotNull(requests.expiresAt),
            gt(requests.expiresAt, at),
            lte(requests.expiresAt, new Date(before)),
            isNull(requests.expiryReminderSentAt),
          ),
        )
        .returning()
      await enqueue(
        tx,
        tenantId,
        rows.map((row) => row.id),
        notify,
        at,
      )
      return rows.map(toRecord)
    })
  }

  async lastStatusChange(
    tenantId: string,
    id: string,
  ): Promise<{ fromStatus: RequestRecord['status'] | null; note: string | null } | null> {
    if (!UUID.test(id)) return null
    const [event] = await this.db
      .select({ fromStatus: requestEvents.fromStatus, note: requestEvents.note })
      .from(requestEvents)
      .where(and(eq(requestEvents.tenantId, tenantId), eq(requestEvents.requestId, id)))
      .orderBy(desc(requestEvents.createdAt), desc(requestEvents.id))
      .limit(1)
    return event ?? null
  }

  async queueMail(tenantId: string, id: string, kinds: MailKind[], at: EpochMs): Promise<boolean> {
    if (!UUID.test(id)) return false
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ id: requests.id })
        .from(requests)
        .where(and(eq(requests.tenantId, tenantId), eq(requests.id, id)))
      if (!row) return false
      await enqueue(tx, tenantId, [id], kinds, new Date(at))
      return true
    })
  }

  async removePersonalData(
    tenantId: string,
    cutoff: EpochMs,
    now: EpochMs,
    keep: readonly string[],
  ): Promise<RetentionResult> {
    // Left alone on behalf of the payment part: requests whose payment is still open.
    const kept = keep.filter((id) => UUID.test(id))
    const notKept = kept.length > 0 ? [notInArray(requests.id, kept)] : []
    const before = new Date(cutoff)
    const removedAt = new Date(now)
    return this.db.transaction(async (tx) => {
      // Past appointments: the name stays for the chronicle. `updated_at` is left untouched.
      const appointments = await tx
        .update(requests)
        .set({
          customerEmail: null,
          customerPhone: null,
          message: null,
          personalDataRemovedAt: removedAt,
        })
        .where(
          and(
            eq(requests.tenantId, tenantId),
            isNull(requests.personalDataRemovedAt),
            eq(requests.status, 'confirmed'),
            lte(requests.endsAt, before),
            ...notKept,
          ),
        )
        .returning({ id: requests.id })

      const anonymized = await tx
        .update(requests)
        .set({
          customerName: null,
          customerEmail: null,
          customerPhone: null,
          message: null,
          personalDataRemovedAt: removedAt,
        })
        .where(
          and(
            eq(requests.tenantId, tenantId),
            isNull(requests.personalDataRemovedAt),
            inArray(requests.status, ['declined', 'expired', 'cancelled']),
            lte(requests.updatedAt, before),
            ...notKept,
          ),
        )
        .returning({ id: requests.id })
      if (anonymized.length > 0) {
        await tx.delete(requestProposals).where(
          and(
            eq(requestProposals.tenantId, tenantId),
            inArray(
              requestProposals.requestId,
              anonymized.map((row) => row.id),
            ),
          ),
        )
        // A reason for declining may name the customer.
        await tx
          .update(requestEvents)
          .set({ note: null })
          .where(
            and(
              eq(requestEvents.tenantId, tenantId),
              inArray(
                requestEvents.requestId,
                anonymized.map((row) => row.id),
              ),
            ),
          )
      }
      return {
        appointments: appointments.length,
        anonymized: anonymized.length,
        requestIds: [...appointments, ...anonymized].map((row) => row.id),
      }
    })
  }
}
