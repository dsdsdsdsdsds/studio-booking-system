import type { EpochMs } from '@studio-booking/core'
import { and, eq, inArray } from 'drizzle-orm'
import type { PaymentLedger } from '../payment/ledger'
import type { BillingAddress, PaymentClaim } from '../payment/method'
import type { Db } from './client'
import { payments } from './schema'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The payment part's claims in Postgres (table `payments`). */
export class DrizzlePaymentLedger implements PaymentLedger {
  constructor(private readonly db: Db) {}

  private one(tenantId: string, requestId: string) {
    return and(eq(payments.tenantId, tenantId), eq(payments.requestId, requestId))
  }

  async find(tenantId: string, requestId: string): Promise<PaymentClaim | null> {
    if (!UUID.test(requestId)) return null
    const [row] = await this.db.select().from(payments).where(this.one(tenantId, requestId))
    if (!row) return null
    return {
      status: row.status,
      billingAddress:
        row.billingStreet !== null && row.billingPostalCode !== null && row.billingCity !== null
          ? {
              street: row.billingStreet,
              postalCode: row.billingPostalCode,
              city: row.billingCity,
              country: row.billingCountry ?? 'CH',
            }
          : null,
    }
  }

  async open(tenantId: string, requestId: string, at: EpochMs): Promise<void> {
    if (!UUID.test(requestId)) return
    await this.db
      .insert(payments)
      .values({ tenantId, requestId, status: 'open', createdAt: new Date(at) })
      .onConflictDoNothing({ target: payments.requestId })
  }

  async markPaid(tenantId: string, requestId: string, at: EpochMs): Promise<boolean> {
    if (!UUID.test(requestId)) return false
    const updated = await this.db
      .update(payments)
      .set({ status: 'paid', paidAt: new Date(at), updatedAt: new Date(at) })
      .where(and(this.one(tenantId, requestId), eq(payments.status, 'open')))
      .returning({ id: payments.id })
    return updated.length > 0
  }

  async release(tenantId: string, requestId: string): Promise<void> {
    if (!UUID.test(requestId)) return
    await this.db
      .delete(payments)
      .where(and(this.one(tenantId, requestId), eq(payments.status, 'open')))
  }

  async setBillingAddress(
    tenantId: string,
    requestId: string,
    address: BillingAddress,
  ): Promise<boolean> {
    if (!UUID.test(requestId)) return false
    const updated = await this.db
      .update(payments)
      .set({
        billingStreet: address.street,
        billingPostalCode: address.postalCode,
        billingCity: address.city,
        billingCountry: address.country,
      })
      .where(this.one(tenantId, requestId))
      .returning({ id: payments.id })
    return updated.length > 0
  }

  async owing(tenantId: string): Promise<string[]> {
    const rows = await this.db
      .select({ requestId: payments.requestId })
      .from(payments)
      .where(and(eq(payments.tenantId, tenantId), eq(payments.status, 'open')))
    return rows.map((row) => row.requestId)
  }

  async forget(tenantId: string, requestIds: string[]): Promise<void> {
    const ids = requestIds.filter((id) => UUID.test(id))
    if (ids.length === 0) return
    await this.db
      .update(payments)
      .set({
        billingStreet: null,
        billingPostalCode: null,
        billingCity: null,
        billingCountry: null,
      })
      .where(and(eq(payments.tenantId, tenantId), inArray(payments.requestId, ids)))
  }
}
