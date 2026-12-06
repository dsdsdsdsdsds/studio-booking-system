import { DEFAULT_SETTINGS, toZonedParts, zonedToUtc } from '../src'
import type {
  AvailabilityInput,
  EpochMs,
  FeedSnapshot,
  Interval,
  IsoWeekday,
  LocationInput,
  OpeningHours,
  RoomInput,
  Slot,
} from '../src'

export const TZ = 'Europe/Zurich'

/** Instant for a wall-clock time in Europe/Zurich. */
export function zh(year: number, month: number, day: number, hour = 0, minute = 0): EpochMs {
  return zonedToUtc(year, month, day, hour, minute, TZ)
}

export function iv(start: EpochMs, end: EpochMs): Interval {
  return { start, end }
}

/** Monday, 7 December 2026, 08:00 (winter time). */
export const NOW = zh(2026, 12, 7, 8)

export function feed(events: Interval[] = [], fetchedAt: EpochMs | null = NOW): FeedSnapshot {
  return { ok: true, fetchedAt, events }
}

export function daily(from: string, to: string): OpeningHours[] {
  return ([1, 2, 3, 4, 5, 6, 7] as IsoWeekday[]).map((weekday) => ({ weekday, from, to }))
}

export function room(id: string, overrides: Partial<RoomInput> = {}): RoomInput {
  return { id, priority: 1, semantics: 'busy', feed: feed(), ...overrides }
}

export function location(id: string, overrides: Partial<LocationInput> = {}): LocationInput {
  return {
    id,
    timezone: TZ,
    studios: [
      {
        id: `${id}-studio`,
        priority: 1,
        openingHours: daily('08:00', '20:00'),
        rooms: [room(`${id}-room`)],
      },
    ],
    availability: [],
    ...overrides,
  }
}

export function input(overrides: Partial<AvailabilityInput> = {}): AvailabilityInput {
  return {
    now: NOW,
    range: iv(NOW, NOW + 60 * 24 * 3_600_000),
    durationMinutes: 60,
    settings: DEFAULT_SETTINGS,
    locations: [],
    blocked: [],
    commitments: [],
    ...overrides,
  }
}

/** Wall-clock start times (`HH:MM`, Europe/Zurich) of the slots. */
export function starts(slots: Slot[]): string[] {
  return slots.map((slot) => {
    const p = toZonedParts(slot.start, TZ)
    return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`
  })
}
