import { DAY, HOUR, MINUTE, isFreeOfCommitments } from '@studio-booking/core'
import type { EpochMs } from '@studio-booking/core'
import { DEFAULT_LOCALE, localized } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { LocationConfig, OfferConfig, TenantConfig } from '../slots/repository'
import { SlotsQueryError, formatLocal, searchSlots } from '../slots/service'
import type { SlotsServiceDeps } from '../slots/service'
import type {
  ConflictGuard,
  RequestRecord,
  RequestsRepository,
  RetentionResult,
} from './repository'

export interface RequestsServiceDeps extends SlotsServiceDeps {
  requests: RequestsRepository
  /** New request number; injected so that tests are deterministic. */
  generateReference: () => string
}

export type RequestErrorCode =
  /** The slot is not (or no longer) requestable. */
  | 'slot_unavailable'
  | 'not_found'
  /** The request has already been confirmed, declined, expired or cancelled. */
  | 'not_open'
  /** The answer deadline or the appointment itself has passed. */
  | 'expired'
  /** Another confirmed appointment overlaps or leaves too little travel time. */
  | 'conflict'

export class RequestError extends Error {
  constructor(
    readonly code: RequestErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'RequestError'
  }
}

export interface SubmitRequestInput {
  tenantSlug: string
  /** Location slug. */
  location: string
  /** Offer slug. */
  offer: string
  /** Start of the chosen slot. */
  start: EpochMs
  name: string
  email: string
  phone: string
  message?: string
  /** Language the customer used; default English. */
  locale?: Locale
  /** Declared by the sender: an assistant acting for the customer says so. Default: person. */
  submittedBy?: 'person' | 'assistant'
}

/** What the customer gets back; never contains the studio address (K8) or internal IDs. */
export interface RequestReceipt {
  reference: string
  status: 'requested'
  /** `false` if the same request had already been stored (double submission). */
  created: boolean
  /** ISO 8601 in UTC. */
  start: string
  end: string
  /** Wall-clock start in the location's time zone, `YYYY-MM-DDTHH:MM`. */
  localStart: string
  location: { slug: string; name: string }
  offer: {
    slug: string
    name: string
    durationMinutes: number
    priceRappen: number
    currency: string
  }
  /** Until when the request will be answered (K5); ISO 8601 in UTC. */
  answerBy: string | null
}

const REFERENCE_ATTEMPTS = 5

function receipt(
  request: RequestRecord,
  location: LocationConfig,
  offer: OfferConfig,
  created: boolean,
): RequestReceipt {
  return {
    reference: request.reference,
    status: 'requested',
    created,
    start: new Date(request.startsAt).toISOString(),
    end: new Date(request.endsAt).toISOString(),
    localStart: formatLocal(request.startsAt, location.timezone),
    location: { slug: location.slug, name: location.name },
    offer: {
      slug: offer.slug,
      name: localized(offer.name, offer.nameI18n, request.locale),
      durationMinutes: request.durationMinutes,
      priceRappen: request.amountRappen,
      currency: request.currency,
    },
    answerBy: request.expiresAt === null ? null : new Date(request.expiresAt).toISOString(),
  }
}

/** Travel buffer around the appointment: everything that could conflict lies inside. */
function conflictGuard(
  candidate: { locationId: string; start: EpochMs; end: EpochMs },
  now: EpochMs,
  settings: TenantConfig['settings'],
): ConflictGuard {
  const travel = settings.travelBufferMinutes * MINUTE
  return {
    range: { start: candidate.start - travel, end: candidate.end + travel },
    isFree: (commitments) => isFreeOfCommitments(candidate, commitments, now, settings),
  }
}

/**
 * Stores a request for a slot (status `requested`).
 *
 * The slot is recomputed from current calendars and appointments: only a slot that would be
 * offered right now can be requested. By default the request does not hold the slot – several
 * customers may request the same time, and only the confirmation blocks it. If the tenant lets
 * open requests hold their slot, the write is additionally guarded against simultaneous requests.
 */
export async function submitRequest(
  deps: RequestsServiceDeps,
  input: SubmitRequestInput,
): Promise<RequestReceipt> {
  const { now, config, offer, locations, slots } = await searchSlots(
    deps,
    { tenantSlug: input.tenantSlug, locations: [input.location], offer: input.offer },
    () => ({ start: input.start, end: input.start + 1 }),
  )
  const location = locations[0]
  const slot = slots.find((s) => s.start === input.start)
  if (!location || !slot) {
    throw new RequestError('slot_unavailable', 'This time is not available (any more)')
  }

  // A double click or a retry on a bad connection must not create a second request.
  const duplicate = await deps.requests.findOpenDuplicate(config.tenantId, {
    locationId: location.id,
    offerId: offer.id,
    startsAt: slot.start,
    customerEmail: input.email,
  })
  if (duplicate) return receipt(duplicate, location, offer, false)

  const studio = location.studios.find((s) => s.id === slot.studioId)
  const guard = config.settings.pendingRequestsBlock
    ? conflictGuard(slot, now, config.settings)
    : null

  for (let attempt = 0; attempt < REFERENCE_ATTEMPTS; attempt++) {
    const result = await deps.requests.createRequest(
      {
        tenantId: config.tenantId,
        reference: deps.generateReference(),
        locationId: location.id,
        offerId: offer.id,
        studioId: slot.studioId,
        roomId: slot.roomId,
        customerName: input.name,
        customerEmail: input.email,
        customerPhone: input.phone,
        message: input.message === undefined || input.message === '' ? null : input.message,
        locale: input.locale ?? DEFAULT_LOCALE,
        submittedBy: input.submittedBy ?? 'person',
        startsAt: slot.start,
        endsAt: slot.end,
        durationMinutes: offer.durationMinutes,
        expiresAt: now + config.requestExpiryHours * HOUR,
        amountRappen: offer.priceRappen,
        currency: offer.currency,
        paymentStatus: studio?.paymentRoute === 'via_studio' ? 'not_applicable' : 'open',
        createdAt: now,
      },
      guard,
      ['request_received_customer', 'request_received_operator'],
    )
    if (result.ok) return receipt(result.request, location, offer, true)
    if (result.reason === 'conflict') {
      throw new RequestError('slot_unavailable', 'This time is not available (any more)')
    }
  }
  throw new Error('Could not generate a unique request reference')
}

async function loadConfig(deps: RequestsServiceDeps, tenantSlug: string): Promise<TenantConfig> {
  const config = await deps.repository.loadTenantConfig(tenantSlug)
  if (!config) throw new SlotsQueryError('unknown_tenant', `Unknown tenant "${tenantSlug}"`)
  return config
}

/**
 * Confirms an open request; from now on it blocks its time (and the travel time around it at
 * other locations).
 *
 * Checked at this moment, serialised per tenant: the request is still open, its deadline and
 * start have not passed, and no other confirmed appointment conflicts. Calendars are NOT read
 * again – the operator has just booked the room herself, so the room feed may already show it
 * as occupied.
 */
export async function confirmRequest(
  deps: RequestsServiceDeps,
  input: { tenantSlug: string; requestId: string },
): Promise<RequestRecord> {
  const now = deps.now()
  const config = await loadConfig(deps, input.tenantSlug)
  const request = await deps.requests.findRequest(config.tenantId, input.requestId)
  if (!request) throw new RequestError('not_found', 'Unknown request')
  if (request.status !== 'requested') {
    throw new RequestError('not_open', `The request is already ${request.status}`)
  }
  if ((request.expiresAt !== null && request.expiresAt <= now) || request.startsAt <= now) {
    throw new RequestError('expired', 'The request has expired')
  }

  const candidate = {
    locationId: request.locationId,
    start: request.startsAt,
    end: request.endsAt,
  }
  const result = await deps.requests.changeStatus(config.tenantId, request.id, {
    from: 'requested',
    to: 'confirmed',
    at: now,
    guard: conflictGuard(candidate, now, config.settings),
    notify: ['request_confirmed_customer'],
  })
  if (result.ok) return result.request
  if (result.reason === 'conflict') {
    throw new RequestError('conflict', 'Another confirmed appointment is in the way')
  }
  if (result.reason === 'not_found') throw new RequestError('not_found', 'Unknown request')
  throw new RequestError('not_open', 'The request is no longer open')
}

/** Declines an open request, optionally with a reason for the log. */
export async function declineRequest(
  deps: RequestsServiceDeps,
  input: { tenantSlug: string; requestId: string; reason?: string },
): Promise<RequestRecord> {
  const config = await loadConfig(deps, input.tenantSlug)
  const result = await deps.requests.changeStatus(config.tenantId, input.requestId, {
    from: 'requested',
    to: 'declined',
    at: deps.now(),
    ...(input.reason ? { note: input.reason } : {}),
    notify: ['request_declined_customer'],
  })
  if (result.ok) return result.request
  if (result.reason === 'not_found') throw new RequestError('not_found', 'Unknown request')
  throw new RequestError('not_open', 'The request is no longer open')
}

/** Sets open requests whose answer deadline has passed to `expired` (Pflichtenheft, section 6). */
export async function expireRequests(
  deps: RequestsServiceDeps,
  tenantSlug: string,
): Promise<RequestRecord[]> {
  const config = await loadConfig(deps, tenantSlug)
  return deps.requests.expireOpenRequests(config.tenantId, deps.now(), ['request_expired_customer'])
}

/** Marks a confirmed appointment as paid; afterwards its contact data falls under the retention. */
export async function markRequestPaid(
  deps: RequestsServiceDeps,
  input: { tenantSlug: string; requestId: string },
): Promise<RequestRecord> {
  const config = await loadConfig(deps, input.tenantSlug)
  const paid = await deps.requests.markPaid(config.tenantId, input.requestId, deps.now())
  if (!paid) throw new RequestError('not_open', 'No confirmed appointment awaiting payment')
  return paid
}

/**
 * Removes personal data that is no longer needed, `retentionDays` after the appointment (or,
 * for requests that never became one, after the last status change). What remains is a
 * chronicle of past appointments with the name only, and anonymous requests.
 */
export async function applyRetention(
  deps: RequestsServiceDeps,
  tenantSlug: string,
): Promise<RetentionResult> {
  const config = await loadConfig(deps, tenantSlug)
  const now = deps.now()
  return deps.requests.removePersonalData(config.tenantId, now - config.retentionDays * DAY, now)
}
