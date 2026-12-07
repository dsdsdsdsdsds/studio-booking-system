import type { Commitment, Interval } from '@studio-booking/core'
import { and, eq, gt, inArray, lt, ne } from 'drizzle-orm'
import type { Db } from './client'
import { requests } from './schema'

/** A database handle or an open transaction. */
export type Executor = Pick<Db, 'select' | 'insert' | 'update' | 'execute'>

/**
 * Open requests (with their expiry) and confirmed appointments of a tenant overlapping `range`,
 * optionally without one request (when that request itself is being confirmed).
 */
export async function selectCommitments(
  db: Executor,
  tenantId: string,
  range: Interval,
  excludeRequestId?: string,
): Promise<Commitment[]> {
  const rows = await db
    .select({
      locationId: requests.locationId,
      startsAt: requests.startsAt,
      endsAt: requests.endsAt,
      status: requests.status,
      expiresAt: requests.expiresAt,
    })
    .from(requests)
    .where(
      and(
        eq(requests.tenantId, tenantId),
        inArray(requests.status, ['requested', 'confirmed']),
        gt(requests.endsAt, new Date(range.start)),
        lt(requests.startsAt, new Date(range.end)),
        excludeRequestId === undefined ? undefined : ne(requests.id, excludeRequestId),
      ),
    )

  return rows.map((row): Commitment => {
    const base = {
      locationId: row.locationId,
      start: row.startsAt.getTime(),
      end: row.endsAt.getTime(),
    }
    if (row.status === 'confirmed') return { ...base, kind: 'confirmed' }
    // An open request without an expiry time counts until it is processed.
    return row.expiresAt
      ? { ...base, kind: 'pending', expiresAt: row.expiresAt.getTime() }
      : { ...base, kind: 'pending' }
  })
}
