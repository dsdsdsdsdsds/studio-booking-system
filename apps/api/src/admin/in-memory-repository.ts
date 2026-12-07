import type {
  AdminCalendarSource,
  AdminRepository,
  AdminSettings,
  CalendarSourceInput,
  SaveCalendarResult,
} from './repository'

/** Settings and calendars kept in memory – for tests. */
export class InMemoryAdminRepository implements AdminRepository {
  readonly sources: AdminCalendarSource[] = []
  private counter = 0

  constructor(
    private readonly tenantId: string,
    public settings: AdminSettings,
  ) {}

  async getSettings(tenantId: string): Promise<AdminSettings | null> {
    return tenantId === this.tenantId ? { ...this.settings } : null
  }

  async updateSettings(tenantId: string, changes: Partial<AdminSettings>): Promise<void> {
    if (tenantId === this.tenantId) this.settings = { ...this.settings, ...changes }
  }

  async listCalendarSources(tenantId: string): Promise<AdminCalendarSource[]> {
    return tenantId === this.tenantId ? this.sources.map((s) => ({ ...s })) : []
  }

  async saveCalendarSource(
    tenantId: string,
    id: string | null,
    input: CalendarSourceInput,
  ): Promise<SaveCalendarResult> {
    if (tenantId !== this.tenantId) return { ok: false, reason: 'not_found' }
    const taken = this.sources.some(
      (s) => s.role === 'room' && input.role === 'room' && s.roomId === input.roomId && s.id !== id,
    )
    if (taken) return { ok: false, reason: 'room_taken' }
    if (id === null) {
      const created: AdminCalendarSource = {
        ...input,
        id: `source-${++this.counter}`,
        externalRef: input.externalRef ?? '',
        lastSyncedAt: null,
        lastSyncError: null,
        failureNotifiedAt: null,
      }
      this.sources.push(created)
      return { ok: true, id: created.id }
    }
    const stored = this.sources.find((s) => s.id === id)
    if (!stored) return { ok: false, reason: 'not_found' }
    const changed =
      input.type !== stored.type || (input.externalRef ?? stored.externalRef) !== stored.externalRef
    Object.assign(stored, { ...input, externalRef: input.externalRef ?? stored.externalRef })
    if (changed) {
      Object.assign(stored, { lastSyncedAt: null, lastSyncError: null, failureNotifiedAt: null })
    }
    return { ok: true, id }
  }

  async deleteCalendarSource(tenantId: string, id: string): Promise<boolean> {
    const index = this.sources.findIndex((s) => tenantId === this.tenantId && s.id === id)
    if (index < 0) return false
    this.sources.splice(index, 1)
    return true
  }

  async setFailureNotified(tenantId: string, ids: string[], at: number | null): Promise<void> {
    for (const source of this.sources) {
      if (tenantId === this.tenantId && ids.includes(source.id)) source.failureNotifiedAt = at
    }
  }
}
