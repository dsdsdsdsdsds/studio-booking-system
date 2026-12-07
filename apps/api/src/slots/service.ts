import { DAY, MINUTE, computeSlots, toZonedParts, zonedToUtc } from '@studio-booking/core'
import type { EpochMs, FeedSnapshot, Interval, LocationInput, Slot } from '@studio-booking/core'
import type { CalendarProvider, CalendarSource } from '../calendar/provider'
import { DEFAULT_LOCALE, localized } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { LocationConfig, OfferConfig, SlotsRepository, TenantConfig } from './repository'

export interface SlotsQuery {
  tenantSlug: string
  /** Location slugs; omitted = all active locations. */
  locations?: string[]
  /** Offer slug. */
  offer: string
  /** `YYYY-MM-DD` (day in the tenant's time zone) or ISO date-time with offset. Default: now. */
  from?: string
  /** Same formats; a plain date includes that whole day. Default: end of the booking horizon. */
  to?: string
  /** Language of translated texts (offer name, approximate location). Default: English. */
  locale?: Locale
}

export interface SlotDto {
  /** ISO 8601 in UTC. */
  start: string
  end: string
  /** Wall-clock start in the location's time zone, `YYYY-MM-DDTHH:MM`. */
  localStart: string
  location: string
  /** Approximate location of the studio (never the address, see K8). */
  area: string | null
  studioId: string
  roomId: string
}

export interface SlotsResult {
  timezone: string
  offer: {
    slug: string
    name: string
    durationMinutes: number
    priceRappen: number
    currency: string
  }
  locations: { slug: string; name: string }[]
  from: string
  to: string
  slots: SlotDto[]
}

export type SlotsErrorCode =
  'unknown_tenant' | 'unknown_offer' | 'unknown_location' | 'invalid_range'

export class SlotsQueryError extends Error {
  constructor(
    readonly code: SlotsErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'SlotsQueryError'
  }
}

export interface SlotsServiceDeps {
  repository: SlotsRepository
  calendar: CalendarProvider
  /** Injected clock, so that tests can fix «now». */
  now: () => EpochMs
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/
const DATE_TIME_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/

/** Parses a range bound; a plain date means the start (or, for `to`, the end) of that day. */
export function parseBound(value: string, timezone: string, bound: 'from' | 'to'): EpochMs {
  const date = DATE_ONLY.exec(value)
  if (date) {
    const [year, month, day] = [Number(date[1]), Number(date[2]), Number(date[3])]
    const instant = zonedToUtc(year, month, day + (bound === 'to' ? 1 : 0), 0, 0, timezone)
    const check = toZonedParts(zonedToUtc(year, month, day, 12, 0, timezone), timezone)
    if (check.year === year && check.month === month && check.day === day) return instant
  } else if (DATE_TIME_WITH_OFFSET.test(value)) {
    const instant = Date.parse(value)
    if (!Number.isNaN(instant)) return instant
  }
  throw new SlotsQueryError(
    'invalid_range',
    `"${bound}" must be a date (YYYY-MM-DD) or an ISO date-time with offset, got "${value}"`,
  )
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

export function formatLocal(instant: EpochMs, timezone: string): string {
  const p = toZonedParts(instant, timezone)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`
}

function selectLocations(config: TenantConfig, slugs: string[] | undefined): LocationConfig[] {
  const active = config.locations.filter((l) => l.status === 'active')
  if (!slugs || slugs.length === 0) return active
  const unique = [...new Set(slugs)]
  return unique.map((slug) => {
    const location = active.find((l) => l.slug === slug)
    if (!location) throw new SlotsQueryError('unknown_location', `Unknown location "${slug}"`)
    return location
  })
}

export interface SlotSearch {
  now: EpochMs
  config: TenantConfig
  offer: OfferConfig
  locations: LocationConfig[]
  /** The searched range, already limited to now … booking horizon. */
  range: Interval
  slots: Slot[]
}

/**
 * Loads configuration, calendars and commitments and computes the requestable slots.
 * `requestedRange` receives the tenant's time zone and the end of the booking horizon.
 */
export async function searchSlots(
  deps: SlotsServiceDeps,
  query: Pick<SlotsQuery, 'tenantSlug' | 'locations' | 'offer'>,
  requestedRange: (context: { now: EpochMs; timezone: string; horizonEnd: EpochMs }) => Interval,
  options: {
    excludeRequestId?: string
    /**
     * The operator books herself: every offer can be chosen, also one the form does not show,
     * and the lead time does not apply (it only exists to leave her time to confirm).
     */
    operator?: boolean
  } = {},
): Promise<SlotSearch> {
  const now = deps.now()
  const config = await deps.repository.loadTenantConfig(query.tenantSlug)
  if (!config) throw new SlotsQueryError('unknown_tenant', `Unknown tenant "${query.tenantSlug}"`)

  const offer = config.offers.find(
    (o) => o.slug === query.offer && (o.bookable || options.operator === true),
  )
  if (!offer) throw new SlotsQueryError('unknown_offer', `Unknown offer "${query.offer}"`)

  const locations = selectLocations(config, query.locations)
  const { timezone } = config
  const settings = options.operator ? { ...config.settings, minLeadMinutes: 0 } : config.settings

  const horizonEnd = now + settings.horizonDays * DAY
  const requested = requestedRange({ now, timezone, horizonEnd })
  if (requested.end <= requested.start) {
    throw new SlotsQueryError('invalid_range', '"to" must be later than "from"')
  }
  // Nothing outside lead time and horizon can be offered, so nothing outside needs to be read.
  const range: Interval = {
    start: Math.max(requested.start, now),
    end: Math.min(requested.end, horizonEnd + 1),
  }

  const duration = offer.durationMinutes * MINUTE
  const travel = settings.travelBufferMinutes * MINUTE
  const readRange: Interval = { start: range.start, end: range.end + duration }

  const readFeed = async (source: CalendarSource): Promise<FeedSnapshot> => {
    try {
      return await deps.calendar.getFeed(source, readRange)
    } catch {
      // Unreachable calendar: counts as occupied / not available (rule 8).
      return { ok: false, fetchedAt: null, events: [] }
    }
  }

  const [locationInputs, blocked, commitments] = await Promise.all([
    Promise.all(
      locations.map(async (location): Promise<LocationInput> => ({
        id: location.id,
        timezone: location.timezone,
        availability: await Promise.all(location.availabilitySources.map(readFeed)),
        studios: await Promise.all(
          location.studios.map(async (studio) => ({
            id: studio.id,
            priority: studio.priority,
            openingHours: studio.openingHours,
            rooms: await Promise.all(
              studio.rooms.map(async (room) => ({
                id: room.id,
                priority: room.priority,
                semantics: room.calendarSource?.semantics ?? 'busy',
                feed: room.calendarSource ? await readFeed(room.calendarSource) : null,
              })),
            ),
          })),
        ),
      })),
    ),
    Promise.all(config.blockedSources.map(readFeed)),
    // Appointments at other locations matter up to one travel buffer away.
    deps.repository.loadCommitments(
      config.tenantId,
      { start: readRange.start - travel, end: readRange.end + travel },
      options.excludeRequestId,
    ),
  ])

  const slots = computeSlots({
    now,
    range,
    durationMinutes: offer.durationMinutes,
    settings,
    locations: locationInputs,
    blocked,
    commitments,
  })
  return { now, config, offer, locations, range, slots }
}

/** Public representation of a slot; never contains the studio address (K8). */
export function toSlotDto(
  slot: Slot,
  location: LocationConfig,
  locale: Locale = DEFAULT_LOCALE,
): SlotDto {
  const studio = location.studios.find((s) => s.id === slot.studioId)
  return {
    start: new Date(slot.start).toISOString(),
    end: new Date(slot.end).toISOString(),
    localStart: formatLocal(slot.start, location.timezone),
    location: location.slug,
    area: studio?.areaDescription
      ? localized(studio.areaDescription, studio.areaDescriptionI18n, locale)
      : null,
    studioId: slot.studioId,
    roomId: slot.roomId,
  }
}

export async function getSlots(deps: SlotsServiceDeps, query: SlotsQuery): Promise<SlotsResult> {
  const { config, offer, locations, range, slots } = await searchSlots(
    deps,
    query,
    ({ now, timezone, horizonEnd }) => ({
      start: query.from === undefined ? now : parseBound(query.from, timezone, 'from'),
      // +1 ms: the range end is exclusive, the horizon itself is still bookable.
      end: query.to === undefined ? horizonEnd + 1 : parseBound(query.to, timezone, 'to'),
    }),
  )

  const locale = query.locale ?? DEFAULT_LOCALE
  const byId = new Map(locations.map((l) => [l.id, l]))
  return {
    timezone: config.timezone,
    offer: {
      slug: offer.slug,
      name: localized(offer.name, offer.nameI18n, locale),
      durationMinutes: offer.durationMinutes,
      priceRappen: offer.priceRappen,
      currency: offer.currency,
    },
    locations: locations.map((l) => ({ slug: l.slug, name: l.name })),
    from: new Date(range.start).toISOString(),
    to: new Date(range.end).toISOString(),
    slots: slots.map((slot) => toSlotDto(slot, byId.get(slot.locationId)!, locale)),
  }
}
