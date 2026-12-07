import type { EpochMs } from '@studio-booking/core'
import type { BillingAddress, PaymentClaim } from './method'

/**
 * Storage of the payment part: one claim per request the customer pays to the operator.
 * Independent of the way of paying, and separate from the requests themselves.
 */
export interface PaymentLedger {
  find(tenantId: string, requestId: string): Promise<PaymentClaim | null>
  /** Makes sure an open claim exists; does nothing if there already is a claim. */
  open(tenantId: string, requestId: string, at: EpochMs): Promise<void>
  /** Open → paid; `false` if there is no open claim. */
  markPaid(tenantId: string, requestId: string, at: EpochMs): Promise<boolean>
  /** Nothing is owed any more: removes an open claim. A paid one stays (it may need a refund). */
  release(tenantId: string, requestId: string): Promise<void>
  /** `false` if there is no claim. */
  setBillingAddress(tenantId: string, requestId: string, address: BillingAddress): Promise<boolean>
  /** Requests with an open claim. */
  owing(tenantId: string): Promise<string[]>
  /** Removes the billing addresses of these requests (retention). */
  forget(tenantId: string, requestIds: string[]): Promise<void>
}

/** Claims kept in memory – for tests. */
export class InMemoryPaymentLedger implements PaymentLedger {
  readonly claims = new Map<string, PaymentClaim>()

  private key(tenantId: string, requestId: string): string {
    return `${tenantId}:${requestId}`
  }

  async find(tenantId: string, requestId: string): Promise<PaymentClaim | null> {
    const claim = this.claims.get(this.key(tenantId, requestId))
    return claim ? { ...claim } : null
  }

  async open(tenantId: string, requestId: string): Promise<void> {
    const key = this.key(tenantId, requestId)
    if (!this.claims.has(key)) this.claims.set(key, { status: 'open', billingAddress: null })
  }

  async markPaid(tenantId: string, requestId: string): Promise<boolean> {
    const claim = this.claims.get(this.key(tenantId, requestId))
    if (claim?.status !== 'open') return false
    claim.status = 'paid'
    return true
  }

  async release(tenantId: string, requestId: string): Promise<void> {
    const key = this.key(tenantId, requestId)
    if (this.claims.get(key)?.status === 'open') this.claims.delete(key)
  }

  async setBillingAddress(
    tenantId: string,
    requestId: string,
    address: BillingAddress,
  ): Promise<boolean> {
    const claim = this.claims.get(this.key(tenantId, requestId))
    if (!claim) return false
    claim.billingAddress = { ...address }
    return true
  }

  async owing(tenantId: string): Promise<string[]> {
    return [...this.claims]
      .filter(([key, claim]) => key.startsWith(`${tenantId}:`) && claim.status === 'open')
      .map(([key]) => key.slice(tenantId.length + 1))
  }

  async forget(tenantId: string, requestIds: string[]): Promise<void> {
    for (const requestId of requestIds) {
      const claim = this.claims.get(this.key(tenantId, requestId))
      if (claim) claim.billingAddress = null
    }
  }
}
