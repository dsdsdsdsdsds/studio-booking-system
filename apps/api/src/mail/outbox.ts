import type { EpochMs } from '@studio-booking/core'
import type { MailKind } from '../requests/repository'

export interface OutboxRecord {
  id: string
  tenantId: string
  requestId: string
  kind: MailKind
  status: 'pending' | 'sent' | 'failed'
  /** Failed attempts so far. */
  attempts: number
  nextAttemptAt: EpochMs
  lastError: string | null
}

/** E-mails waiting to be sent. Every method is scoped to one tenant. */
export interface MailOutbox {
  /** Pending e-mails whose next attempt is due, oldest first. */
  listDue(tenantId: string, now: EpochMs, limit: number): Promise<OutboxRecord[]>
  markSent(tenantId: string, id: string, at: EpochMs): Promise<void>
  /** Counts a failed attempt; `retryAt = null` gives up for good. */
  markFailed(tenantId: string, id: string, error: string, retryAt: EpochMs | null): Promise<void>
}
