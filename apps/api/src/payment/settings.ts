import type { EpochMs } from '@studio-booking/core'

/**
 * The payment part's own settings: who is paid (payee of the QR-bill, VAT) and which studios
 * charge their customers themselves. Kept apart from the settings of the booking part.
 */
export interface PaymentSettings {
  payeeName: string | null
  /** IBAN or QR-IBAN of a Swiss or Liechtenstein account. */
  payeeIban: string | null
  payeeStreet: string | null
  payeeBuildingNumber: string | null
  payeePostalCode: string | null
  payeeCity: string | null
  /** Two-letter country code. */
  payeeCountry: string
  /** VAT number as printed on the bill; `null` = not liable. */
  vatNumber: string | null
  /** VAT rate contained in the prices, in hundredths of a percent (810 = 8.1 %). */
  vatRateBasisPoints: number | null
  /** Studios that bill the customer themselves: no claim and no bill from the operator there. */
  studiosCollecting: string[]
}

export const NO_PAYMENT_SETTINGS: PaymentSettings = {
  payeeName: null,
  payeeIban: null,
  payeeStreet: null,
  payeeBuildingNumber: null,
  payeePostalCode: null,
  payeeCity: null,
  payeeCountry: 'CH',
  vatNumber: null,
  vatRateBasisPoints: null,
  studiosCollecting: [],
}

/** Storage of the payment settings, one set per tenant. */
export interface PaymentSettingsStore {
  /** The stored settings; the empty ones if nothing has been saved yet. */
  get(tenantId: string): Promise<PaymentSettings>
  save(tenantId: string, settings: PaymentSettings, at: EpochMs): Promise<void>
}

/** Payment settings kept in memory – for tests. */
export class InMemoryPaymentSettingsStore implements PaymentSettingsStore {
  private readonly stored = new Map<string, PaymentSettings>()

  constructor(initial: Record<string, Partial<PaymentSettings>> = {}) {
    for (const [tenantId, settings] of Object.entries(initial)) {
      this.stored.set(tenantId, { ...NO_PAYMENT_SETTINGS, ...settings })
    }
  }

  async get(tenantId: string): Promise<PaymentSettings> {
    const settings = this.stored.get(tenantId) ?? NO_PAYMENT_SETTINGS
    return { ...settings, studiosCollecting: [...settings.studiosCollecting] }
  }

  async save(tenantId: string, settings: PaymentSettings): Promise<void> {
    this.stored.set(tenantId, { ...settings, studiosCollecting: [...settings.studiosCollecting] })
  }
}
