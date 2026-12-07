import type { EpochMs } from '@studio-booking/core'
import { and, asc, eq, lte, sql } from 'drizzle-orm'
import type { MailOutbox, OutboxRecord } from '../mail/outbox'
import type { Db } from './client'
import { mailOutbox } from './schema'

const MAX_ERROR_LENGTH = 200

/** Outbox of e-mails in Postgres. Every query filters by `tenant_id`. */
export class DrizzleMailOutbox implements MailOutbox {
  constructor(private readonly db: Db) {}

  async listDue(tenantId: string, now: EpochMs, limit: number): Promise<OutboxRecord[]> {
    const rows = await this.db
      .select()
      .from(mailOutbox)
      .where(
        and(
          eq(mailOutbox.tenantId, tenantId),
          eq(mailOutbox.status, 'pending'),
          lte(mailOutbox.nextAttemptAt, new Date(now)),
        ),
      )
      .orderBy(asc(mailOutbox.createdAt), asc(mailOutbox.id))
      .limit(limit)
    return rows.map((row) => ({
      id: row.id,
      tenantId: row.tenantId,
      requestId: row.requestId,
      kind: row.kind,
      status: row.status,
      attempts: row.attempts,
      nextAttemptAt: row.nextAttemptAt.getTime(),
      lastError: row.lastError,
    }))
  }

  async markSent(tenantId: string, id: string, at: EpochMs): Promise<void> {
    await this.db
      .update(mailOutbox)
      .set({ status: 'sent', sentAt: new Date(at), lastError: null })
      .where(and(eq(mailOutbox.tenantId, tenantId), eq(mailOutbox.id, id)))
  }

  async markFailed(
    tenantId: string,
    id: string,
    error: string,
    retryAt: EpochMs | null,
  ): Promise<void> {
    await this.db
      .update(mailOutbox)
      .set({
        attempts: sql`${mailOutbox.attempts} + 1`,
        lastError: error.slice(0, MAX_ERROR_LENGTH),
        ...(retryAt === null
          ? { status: 'failed' as const }
          : { nextAttemptAt: new Date(retryAt) }),
      })
      .where(and(eq(mailOutbox.tenantId, tenantId), eq(mailOutbox.id, id)))
  }
}
