import type { EpochMs } from '@studio-booking/core'
import { eq } from 'drizzle-orm'
import { NO_PAYMENT_SETTINGS } from '../payment/settings'
import type { PaymentSettings, PaymentSettingsStore } from '../payment/settings'
import type { Db } from './client'
import { paymentSettings } from './schema'

/** The payment part's settings in Postgres (table `payment_settings`). */
export class DrizzlePaymentSettingsStore implements PaymentSettingsStore {
  constructor(private readonly db: Db) {}

  async get(tenantId: string): Promise<PaymentSettings> {
    const [row] = await this.db
      .select()
      .from(paymentSettings)
      .where(eq(paymentSettings.tenantId, tenantId))
    if (!row) return { ...NO_PAYMENT_SETTINGS }
    return {
      payeeName: row.payeeName,
      payeeIban: row.payeeIban,
      payeeStreet: row.payeeStreet,
      payeeBuildingNumber: row.payeeBuildingNumber,
      payeePostalCode: row.payeePostalCode,
      payeeCity: row.payeeCity,
      payeeCountry: row.payeeCountry,
      vatNumber: row.vatNumber,
      vatRateBasisPoints: row.vatRateBasisPoints,
      studiosCollecting: row.studiosCollecting,
    }
  }

  async save(tenantId: string, settings: PaymentSettings, at: EpochMs): Promise<void> {
    const values = { ...settings, updatedAt: new Date(at) }
    await this.db
      .insert(paymentSettings)
      .values({ ...values, tenantId })
      .onConflictDoUpdate({ target: paymentSettings.tenantId, set: values })
  }
}
