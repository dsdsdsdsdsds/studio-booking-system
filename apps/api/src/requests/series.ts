import type { EpochMs } from '@studio-booking/core'
import type { PaymentContext } from '../payment/method'
import type { TenantConfig } from '../slots/repository'
import type { RequestRecord, RequestsRepository } from './repository'

/**
 * A series: appointments the operator booked for one customer in one go. They are confirmed
 * and billed together; a cancelled one is made up for with another appointment instead of
 * being refunded (decision of 2026-12-07).
 */

/** The requests of the series a request belongs to; `null` for a single request. */
export async function loadSeries(
  requests: Pick<RequestsRepository, 'listSeries'>,
  request: Pick<RequestRecord, 'tenantId' | 'seriesId'>,
): Promise<RequestRecord[] | null> {
  return request.seriesId === null ? null : requests.listSeries(request.tenantId, request.seriesId)
}

/** The request as the payment part needs it, or `null` if its offer or location is gone. */
export function toPaymentContext(
  config: TenantConfig,
  request: RequestRecord,
  series: RequestRecord[] | null,
  now: EpochMs,
): PaymentContext | null {
  const offer = config.offers.find((o) => o.id === request.offerId)
  const location = config.locations.find((l) => l.id === request.locationId)
  if (!offer || !location) return null
  return { config, request, offer, location, now, ...(series ? { series } : {}) }
}

/**
 * How many appointments of the series are still to be made up for: those cancelled in time
 * (by the customer) or by the operator, minus the ones already booked in their place.
 */
export function appointmentsToMakeUp(series: readonly RequestRecord[]): number {
  const cancelled = series.filter((r) => r.status === 'cancelled' && !r.cancellationFee).length
  const madeUp = series.filter(
    (r) => r.seriesReplacement && (r.status === 'confirmed' || r.status === 'cancelled'),
  ).length
  return Math.max(0, cancelled - madeUp)
}
