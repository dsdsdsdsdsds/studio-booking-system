import { DAY, HOUR, MINUTE, isFreeOfCommitments } from '@studio-booking/core'
import type { EpochMs } from '@studio-booking/core'
import { DEFAULT_LOCALE, localized } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { BillingAddress, PaymentContext } from '../payment/method'
import type { Payments } from '../payment/payments'
import type { LocationConfig, OfferConfig, TenantConfig } from '../slots/repository'
import { SlotsQueryError, formatLocal, searchSlots } from '../slots/service'
import type { SlotsServiceDeps } from '../slots/service'
import type {
  ConflictGuard,
  ProposalRecord,
  RequestRecord,
  RequestsRepository,
  RetentionResult,
} from './repository'

export interface RequestsServiceDeps extends SlotsServiceDeps {
  requests: RequestsRepository
  /** New request number; injected so that tests are deterministic. */
  generateReference: () => string
  /** The payment part; the booking part only knows this interface. */
  payment: Payments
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
  /** Not one to three different times. */
  | 'invalid_alternatives'
  /** Street, postal code or town missing or too long, or a country that is not offered. */
  | 'invalid_address'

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

/** The request as the payment part needs it, or `null` if its offer or location is gone. */
export function paymentContext(
  deps: Pick<RequestsServiceDeps, 'now'>,
  config: TenantConfig,
  request: RequestRecord,
): PaymentContext | null {
  const offer = config.offers.find((o) => o.id === request.offerId)
  const location = config.locations.find((l) => l.id === request.locationId)
  return offer && location ? { config, request, offer, location, now: deps.now() } : null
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
  if (result.ok) {
    // From now on the amount is due; who collects it and how is up to the payment part.
    const payment = paymentContext(deps, config, result.request)
    if (payment) await deps.payment.due(payment)
    return result.request
  }
  if (result.reason === 'conflict') {
    throw new RequestError('conflict', 'Another confirmed appointment is in the way')
  }
  if (result.reason === 'not_found') throw new RequestError('not_found', 'Unknown request')
  throw new RequestError('not_open', 'The request is no longer open')
}

export interface BookForCustomerInput {
  tenantSlug: string
  /** Location slug. */
  location: string
  /** Offer slug; may be an offer the form does not show. */
  offer: string
  start: EpochMs
  /** Studio and room the operator saw free when she chose the time. */
  studioId: string
  roomId: string
  name: string
  email: string
  phone?: string
  /** Language of the customer's e-mails. */
  locale: Locale
  message?: string
}

/**
 * The operator books an appointment for a customer herself: it is confirmed at once and the
 * customer receives the confirmation (with calendar entry, payment details and their link to
 * cancel) – no acknowledgement, no deadline.
 *
 * As with every confirmation, calendars are NOT read again: the operator picks a free time,
 * books the room in the studio's system and then saves, so the room feed may already show the
 * room as occupied. Checked at the moment of writing, serialised per tenant: the time lies ahead
 * and no other confirmed appointment conflicts (travel time included).
 */
export async function bookForCustomer(
  deps: RequestsServiceDeps,
  input: BookForCustomerInput,
): Promise<RequestRecord> {
  const now = deps.now()
  const config = await loadConfig(deps, input.tenantSlug)
  const offer = config.offers.find((o) => o.slug === input.offer)
  const location = config.locations.find((l) => l.slug === input.location && l.status === 'active')
  const room = location?.studios
    .find((s) => s.id === input.studioId)
    ?.rooms.find((r) => r.id === input.roomId)
  if (!offer || !location || !room || input.start <= now) {
    throw new RequestError('slot_unavailable', 'This time cannot be booked')
  }
  const candidate = {
    locationId: location.id,
    start: input.start,
    end: input.start + offer.durationMinutes * MINUTE,
  }

  let created: RequestRecord | null = null
  for (let attempt = 0; attempt < REFERENCE_ATTEMPTS && !created; attempt++) {
    const result = await deps.requests.createRequest(
      {
        tenantId: config.tenantId,
        reference: deps.generateReference(),
        locationId: location.id,
        offerId: offer.id,
        studioId: input.studioId,
        roomId: input.roomId,
        customerName: input.name,
        customerEmail: input.email,
        customerPhone: input.phone === undefined || input.phone === '' ? null : input.phone,
        message: input.message === undefined || input.message === '' ? null : input.message,
        locale: input.locale,
        submittedBy: 'operator',
        startsAt: candidate.start,
        endsAt: candidate.end,
        durationMinutes: offer.durationMinutes,
        expiresAt: null,
        amountRappen: offer.priceRappen,
        currency: offer.currency,
        createdAt: now,
      },
      conflictGuard(candidate, now, config.settings),
      [],
    )
    if (result.ok) created = result.request
    else if (result.reason === 'conflict') {
      throw new RequestError('conflict', 'Another confirmed appointment is in the way')
    }
  }
  if (!created) throw new Error('Could not generate a unique request reference')

  try {
    return await confirmRequest(deps, { tenantSlug: input.tenantSlug, requestId: created.id })
  } catch (error) {
    // Another confirmation slipped in between: the customer never heard of this entry, so it
    // is closed without any e-mail.
    await deps.requests.changeStatus(config.tenantId, created.id, {
      from: 'requested',
      to: 'declined',
      at: deps.now(),
      note: 'Booking by the operator could not be confirmed',
    })
    throw error
  }
}

/**
 * Declines a request, optionally with a message to the customer. Also possible while proposals
 * are waiting for the customer's answer: they are withdrawn with it.
 */
export async function declineRequest(
  deps: RequestsServiceDeps,
  input: { tenantSlug: string; requestId: string; reason?: string },
): Promise<RequestRecord> {
  const config = await loadConfig(deps, input.tenantSlug)
  const request = await deps.requests.findRequest(config.tenantId, input.requestId)
  if (!request) throw new RequestError('not_found', 'Unknown request')
  if (request.status !== 'requested' && request.status !== 'alternative_proposed') {
    throw new RequestError('not_open', `The request is already ${request.status}`)
  }
  const result = await deps.requests.changeStatus(config.tenantId, input.requestId, {
    from: request.status,
    to: 'declined',
    at: deps.now(),
    proposals: [],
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

/**
 * Reminds the operator of open requests that expire soon (Pflichtenheft A6), once per deadline.
 * Nothing happens if reminders are switched off or the lead is not shorter than the deadline.
 */
export async function remindOfExpiringRequests(
  deps: RequestsServiceDeps,
  tenantSlug: string,
): Promise<RequestRecord[]> {
  const config = await loadConfig(deps, tenantSlug)
  const lead = config.expiryReminderHours
  if (lead <= 0 || lead >= config.requestExpiryHours) return []
  const now = deps.now()
  return deps.requests.remindExpiring(config.tenantId, now, now + lead * HOUR, [
    'request_expiring_operator',
  ])
}

/** Marks the payment of an appointment as received; afterwards its contact data falls under the retention. */
export async function markRequestPaid(
  deps: RequestsServiceDeps,
  input: { tenantSlug: string; requestId: string },
): Promise<RequestRecord> {
  const config = await loadConfig(deps, input.tenantSlug)
  const request = await deps.requests.findRequest(config.tenantId, input.requestId)
  const payment = request ? paymentContext(deps, config, request) : null
  if (!request || !payment || !(await deps.payment.markPaid(payment))) {
    throw new RequestError('not_open', 'No appointment awaiting payment')
  }
  return request
}

/**
 * Removes personal data that is no longer needed, `retentionDays` after the appointment (or,
 * for requests that never became one, after the last status change). What remains is a
 * chronicle of past appointments with the name only, and anonymous requests.
 */
export async function applyRetention(
  deps: RequestsServiceDeps,
  tenantSlug: string,
): Promise<Pick<RetentionResult, 'appointments' | 'anonymized'>> {
  const config = await loadConfig(deps, tenantSlug)
  const now = deps.now()
  // While a payment is open the customer must stay reachable.
  const keep = await deps.payment.owing(config.tenantId)
  const result = await deps.requests.removePersonalData(
    config.tenantId,
    now - config.retentionDays * DAY,
    now,
    keep,
  )
  await deps.payment.forget(config.tenantId, result.requestIds)
  return { appointments: result.appointments, anonymized: result.anonymized }
}

/** How many alternatives the operator may propose at once (Pflichtenheft, section 6). */
export const MAX_ALTERNATIVES = 3

function assertAnswerable(request: RequestRecord, now: EpochMs): void {
  if ((request.expiresAt !== null && request.expiresAt <= now) || request.startsAt <= now) {
    throw new RequestError('expired', 'The request has expired')
  }
}

/**
 * Instead of confirming or declining, the operator proposes one to three other times. They
 * must be requestable right now. The customer then has `requestExpiryHours` to accept one
 * through their link; the originally requested time is off the table. Proposing again while
 * the customer has not answered replaces the earlier proposals and restarts the deadline.
 */
export async function proposeAlternatives(
  deps: RequestsServiceDeps,
  input: {
    tenantSlug: string
    requestId: string
    /** Location slug and start of each proposed slot. */
    choices: { location: string; start: EpochMs }[]
    /** Optional message to the customer. */
    message?: string
  },
): Promise<RequestRecord> {
  const now = deps.now()
  const config = await loadConfig(deps, input.tenantSlug)
  const request = await deps.requests.findRequest(config.tenantId, input.requestId)
  if (!request) throw new RequestError('not_found', 'Unknown request')
  // Proposals that are still waiting for the customer may be replaced by new ones.
  const replacing = request.status === 'alternative_proposed'
  if (request.status !== 'requested' && !replacing) {
    throw new RequestError('not_open', `The request is already ${request.status}`)
  }
  if (replacing) {
    // The originally requested time no longer matters, only the customer's deadline.
    if (request.expiresAt !== null && request.expiresAt <= now) {
      throw new RequestError('expired', 'The proposals have expired')
    }
  } else {
    assertAnswerable(request, now)
  }

  const distinct = new Set(input.choices.map((c) => `${c.location}|${c.start}`))
  if (
    input.choices.length < 1 ||
    input.choices.length > MAX_ALTERNATIVES ||
    distinct.size !== input.choices.length
  ) {
    throw new RequestError('invalid_alternatives', 'Choose one to three different times')
  }
  const offer = config.offers.find((o) => o.id === request.offerId)
  if (!offer) throw new RequestError('not_found', 'The offer no longer exists')

  const proposals = []
  for (const choice of input.choices) {
    const { slots } = await searchSlots(
      deps,
      { tenantSlug: input.tenantSlug, locations: [choice.location], offer: offer.slug },
      () => ({ start: choice.start, end: choice.start + 1 }),
    )
    const slot = slots.find((s) => s.start === choice.start)
    if (!slot) throw new RequestError('slot_unavailable', 'A chosen time is not available any more')
    proposals.push({
      locationId: slot.locationId,
      studioId: slot.studioId,
      roomId: slot.roomId,
      startsAt: slot.start,
      endsAt: slot.end,
    })
  }

  const result = await deps.requests.changeStatus(config.tenantId, request.id, {
    from: request.status,
    to: 'alternative_proposed',
    at: now,
    proposals,
    expiresAt: now + config.requestExpiryHours * HOUR,
    ...(input.message ? { note: input.message } : {}),
    notify: ['alternative_proposed_customer'],
  })
  if (result.ok) return result.request
  if (result.reason === 'not_found') throw new RequestError('not_found', 'Unknown request')
  throw new RequestError('not_open', 'The request is no longer open')
}

/**
 * The customer accepts one of the proposed times. The request moves to that time and is open
 * again: the operator still has to book the studio and confirm (a confirmation is only ever
 * sent once the room is booked).
 */
export async function acceptAlternative(
  deps: RequestsServiceDeps,
  input: { tenantSlug: string; requestId: string; proposalId: string },
): Promise<RequestRecord> {
  const now = deps.now()
  const config = await loadConfig(deps, input.tenantSlug)
  const request = await deps.requests.findRequest(config.tenantId, input.requestId)
  if (!request) throw new RequestError('not_found', 'Unknown request')
  if (request.status !== 'alternative_proposed') {
    throw new RequestError('not_open', 'There are no proposals to accept')
  }
  if (request.expiresAt !== null && request.expiresAt <= now) {
    throw new RequestError('expired', 'The proposals have expired')
  }
  const proposals = await deps.requests.listProposals(config.tenantId, request.id)
  const proposal = proposals.find((p) => p.id === input.proposalId)
  if (!proposal) throw new RequestError('not_found', 'Unknown proposal')

  // Still requestable? Calendars and appointments may have changed since the proposal.
  const location = config.locations.find((l) => l.id === proposal.locationId)
  const offer = config.offers.find((o) => o.id === request.offerId)
  const unavailable = () =>
    new RequestError('slot_unavailable', 'This time is not available (any more)')
  if (!location || !offer) throw unavailable()
  const { slots } = await searchSlots(
    deps,
    { tenantSlug: input.tenantSlug, locations: [location.slug], offer: offer.slug },
    () => ({ start: proposal.startsAt, end: proposal.startsAt + 1 }),
    // Its own proposals must not stand in the way of the request.
    { excludeRequestId: request.id },
  )
  const slot = slots.find((s) => s.start === proposal.startsAt)
  if (!slot) throw unavailable()

  const moved = {
    locationId: slot.locationId,
    studioId: slot.studioId,
    roomId: slot.roomId,
    startsAt: slot.start,
    endsAt: slot.end,
  }
  const result = await deps.requests.changeStatus(config.tenantId, request.id, {
    from: 'alternative_proposed',
    to: 'requested',
    at: now,
    slot: moved,
    proposals: [],
    expiresAt: now + config.requestExpiryHours * HOUR,
    guard: conflictGuard(
      { locationId: moved.locationId, start: moved.startsAt, end: moved.endsAt },
      now,
      config.settings,
    ),
    notify: ['request_received_customer', 'alternative_accepted_operator'],
  })
  if (result.ok) return result.request
  if (result.reason === 'conflict') throw unavailable()
  if (result.reason === 'not_found') throw new RequestError('not_found', 'Unknown request')
  throw new RequestError('not_open', 'There are no proposals to accept')
}

export interface CancellationTerms {
  /** Whether the request can be cancelled at all (not yet processed to an end, not in the past). */
  possible: boolean
  /** A customer cancelling now pays nothing. */
  free: boolean
  /** Until when a customer can cancel a confirmed appointment free of charge. */
  freeUntil: EpochMs
}

/** What cancelling would mean right now (Pflichtenheft, section 11.3). Hours are real hours. */
export function cancellationTerms(
  request: Pick<RequestRecord, 'status' | 'startsAt'>,
  config: Pick<TenantConfig, 'freeCancellationHours'>,
  now: EpochMs,
): CancellationTerms {
  const freeUntil = request.startsAt - config.freeCancellationHours * HOUR
  const confirmed = request.status === 'confirmed'
  const open = request.status === 'requested' || request.status === 'alternative_proposed'
  return {
    possible: open || (confirmed && request.startsAt > now),
    free: !confirmed || now <= freeUntil,
    freeUntil,
  }
}

/**
 * Cancels a confirmed appointment, or withdraws a request that is still open.
 *
 * By the customer: free of charge until `freeCancellationHours` before the appointment,
 * afterwards the full amount stays due. By the operator: always free of charge. The time
 * becomes requestable again; the studio booking has to be cancelled by the operator herself.
 */
export async function cancelRequest(
  deps: RequestsServiceDeps,
  input: {
    tenantSlug: string
    requestId: string
    by: 'customer' | 'operator'
    /** Optional message to the other side. */
    message?: string
  },
): Promise<RequestRecord> {
  const now = deps.now()
  const config = await loadConfig(deps, input.tenantSlug)
  const request = await deps.requests.findRequest(config.tenantId, input.requestId)
  if (!request) throw new RequestError('not_found', 'Unknown request')
  const terms = cancellationTerms(request, config, now)
  if (!terms.possible) {
    throw request.status === 'confirmed'
      ? new RequestError('expired', 'The appointment has already started')
      : new RequestError('not_open', `The request is already ${request.status}`)
  }

  const fee = input.by === 'customer' && !terms.free
  const result = await deps.requests.changeStatus(config.tenantId, request.id, {
    from: request.status,
    to: 'cancelled',
    at: now,
    cancellation: { by: input.by, fee },
    proposals: [],
    ...(input.message ? { note: input.message } : {}),
    notify:
      input.by === 'customer'
        ? ['request_cancelled_customer', 'request_cancelled_operator']
        : ['request_cancelled_customer'],
  })
  if (result.ok) {
    // Nothing is owed any more, unless the customer cancelled too late. What was already paid
    // stays with the payment part as paid: the operator has to refund it.
    const payment = paymentContext(deps, config, result.request)
    if (payment && !fee) await deps.payment.waived(payment)
    return result.request
  }
  if (result.reason === 'not_found') throw new RequestError('not_found', 'Unknown request')
  throw new RequestError('not_open', 'The request has been processed in the meantime')
}

/** Proposals of a request with what is needed to show them. */
export async function loadProposals(
  deps: RequestsServiceDeps,
  config: TenantConfig,
  requestId: string,
): Promise<{ proposal: ProposalRecord; location: LocationConfig }[]> {
  const proposals = await deps.requests.listProposals(config.tenantId, requestId)
  return proposals.flatMap((proposal) => {
    const location = config.locations.find((l) => l.id === proposal.locationId)
    return location ? [{ proposal, location }] : []
  })
}

/**
 * Whether the customer can get an invoice for this request: personal data that has not been
 * removed yet, and a payment part that issues invoices for it.
 */
export async function invoiceAvailable(
  deps: Pick<RequestsServiceDeps, 'payment' | 'now'>,
  request: RequestRecord,
  config: TenantConfig,
): Promise<boolean> {
  if (request.personalDataRemovedAt !== null || request.customerEmail === null) return false
  const payment = paymentContext(deps, config, request)
  return payment ? deps.payment.canInvoice(payment) : false
}

/**
 * The customer asks for an invoice showing their address (e.g. for the health insurance): the
 * payment part stores the address and the invoice is e-mailed again. Asked for only after the
 * confirmation and only from those who want it (decision of 2026-12-07).
 */
export async function requestInvoice(
  deps: RequestsServiceDeps,
  input: { tenantSlug: string; requestId: string; address: BillingAddress },
): Promise<RequestRecord> {
  const config = await loadConfig(deps, input.tenantSlug)
  const request = await deps.requests.findRequest(config.tenantId, input.requestId)
  if (!request) throw new RequestError('not_found', 'Request not found')
  const payment = paymentContext(deps, config, request)
  if (!payment || !(await invoiceAvailable(deps, request, config))) {
    throw new RequestError('not_open', 'No invoice available for this request')
  }
  const stored = await deps.payment.setBillingAddress(payment, input.address)
  if (stored === 'invalid') throw new RequestError('invalid_address', 'Incomplete address')
  if (stored !== 'ok') throw new RequestError('not_open', 'No invoice available for this request')
  await deps.requests.queueMail(config.tenantId, request.id, ['invoice_customer'], deps.now())
  return request
}
