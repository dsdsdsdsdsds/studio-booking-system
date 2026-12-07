import type { Commitment, Interval } from '@studio-booking/core'
import type { SlotsRepository, TenantConfig } from './repository'

/** Repository over fixed data – for tests and fixtures. */
export class InMemorySlotsRepository implements SlotsRepository {
  constructor(
    private readonly tenants: Record<string, TenantConfig>,
    private readonly commitments: Record<string, Commitment[]> = {},
    /** Optional live source of commitments, e.g. an in-memory requests repository. */
    private readonly requests?: {
      commitments(tenantId: string, range: Interval, excludeId?: string): Commitment[]
    },
  ) {}

  async loadTenantConfig(tenantSlug: string): Promise<TenantConfig | null> {
    return this.tenants[tenantSlug] ?? null
  }

  async loadCommitments(
    tenantId: string,
    range: Interval,
    excludeRequestId?: string,
  ): Promise<Commitment[]> {
    const fixed = (this.commitments[tenantId] ?? []).filter(
      (c) => c.end > range.start && c.start < range.end,
    )
    return [...fixed, ...(this.requests?.commitments(tenantId, range, excludeRequestId) ?? [])]
  }
}
