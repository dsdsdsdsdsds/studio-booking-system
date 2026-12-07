import { and, eq } from 'drizzle-orm'
import type { CalendarSource, CalendarSyncRecorder, CalendarSyncResult } from '../calendar/provider'
import type { Db } from './client'
import { calendarSources } from './schema'

const MAX_ERROR_LENGTH = 500

/** Writes the sync status of a calendar source (`last_synced_at`, `last_sync_error`). */
export class DrizzleCalendarSyncRepository implements CalendarSyncRecorder {
  constructor(private readonly db: Db) {}

  async recordSync(source: CalendarSource, result: CalendarSyncResult): Promise<void> {
    await this.db
      .update(calendarSources)
      .set(
        result.ok
          ? { lastSyncedAt: new Date(result.syncedAt), lastSyncError: null }
          : // `last_synced_at` keeps the time of the last successful read.
            { lastSyncError: result.error.slice(0, MAX_ERROR_LENGTH) },
      )
      .where(and(eq(calendarSources.tenantId, source.tenantId), eq(calendarSources.id, source.id)))
  }
}
