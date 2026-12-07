import { clip, covers, expand, intersect, normalize, subtract, union } from './intervals'
import { DAY, MINUTE, expandOpeningHours, localMinuteOfDay } from './time'
import type {
  AvailabilityInput,
  AvailabilitySettings,
  Commitment,
  EpochMs,
  FeedSnapshot,
  Interval,
  LocationInput,
  RoomInput,
  Slot,
  StudioInput,
} from './types'

/** A feed is usable if it was read successfully and is not older than the allowed age. */
export function isFeedFresh(
  feed: FeedSnapshot | null,
  now: EpochMs,
  settings: Pick<AvailabilitySettings, 'feedMaxAgeMinutes'>,
): feed is FeedSnapshot {
  if (!feed || !feed.ok || feed.fetchedAt === null) return false
  return now - feed.fetchedAt <= settings.feedMaxAgeMinutes * MINUTE
}

/** Commitments that currently occupy the trainer (expired provisional holds are dropped). */
export function activeCommitments(commitments: readonly Commitment[], now: EpochMs): Commitment[] {
  return commitments.filter(
    (c) => c.kind === 'confirmed' || c.expiresAt === undefined || c.expiresAt > now,
  )
}

/**
 * Free time of one room inside `window`.
 * Busy feed: opening hours minus occupancies. Free feed: the release windows themselves.
 * Missing, unreachable or stale feed: nothing is free (better no slots than wrong ones).
 */
export function roomFreeIntervals(
  room: RoomInput,
  studio: Pick<StudioInput, 'openingHours'>,
  timezone: string,
  window: Interval,
  now: EpochMs,
  settings: Pick<AvailabilitySettings, 'feedMaxAgeMinutes'>,
): Interval[] {
  if (!isFeedFresh(room.feed, now, settings)) return []
  if (room.semantics === 'free') return clip(room.feed.events, window)
  return subtract(expandOpeningHours(studio.openingHours, window, timezone), room.feed.events)
}

/**
 * Time taken by commitments from the point of view of one location: appointments there, and
 * appointments elsewhere widened by the travel buffer. Open requests only count if the settings
 * let them hold their slot; expired ones never do.
 */
export function occupiedIntervals(
  locationId: string,
  commitments: readonly Commitment[],
  now: EpochMs,
  settings: Pick<AvailabilitySettings, 'travelBufferMinutes' | 'pendingRequestsBlock'>,
): Interval[] {
  const blocking = activeCommitments(commitments, now).filter(
    (c) => c.kind === 'confirmed' || settings.pendingRequestsBlock,
  )
  const here = blocking.filter((c) => c.locationId === locationId)
  const elsewhere = blocking.filter((c) => c.locationId !== locationId)
  return union(here, expand(elsewhere, settings.travelBufferMinutes * MINUTE))
}

/**
 * Whether an appointment can take place next to the given commitments (same rules as for
 * offering slots). Used when a request is stored or confirmed, so that two appointments can
 * never overlap or leave too little travel time, whatever was offered earlier.
 */
export function isFreeOfCommitments(
  candidate: { locationId: string; start: EpochMs; end: EpochMs },
  commitments: readonly Commitment[],
  now: EpochMs,
  settings: Pick<AvailabilitySettings, 'travelBufferMinutes' | 'pendingRequestsBlock'>,
): boolean {
  return occupiedIntervals(candidate.locationId, commitments, now, settings).every(
    (taken) => taken.end <= candidate.start || taken.start >= candidate.end,
  )
}

/**
 * Time in which the trainer can take an appointment at the location:
 * availability there (or any time, in mode `unless_blocked`), minus blockings, minus commitments (those at other locations
 * widened by the travel buffer).
 */
export function trainerFreeIntervals(
  location: LocationInput,
  input: Pick<AvailabilityInput, 'now' | 'blocked' | 'commitments' | 'settings'>,
  window: Interval,
): Interval[] {
  const { now, settings } = input
  // A stale «blocked» calendar could hide a blocking, so nothing is offered at all.
  if (input.blocked.some((feed) => !isFeedFresh(feed, now, settings))) return []

  const available =
    settings.availabilityMode === 'unless_blocked'
      ? // Available at any time; rooms, blockings and commitments still limit the result.
        [window]
      : union(
          ...location.availability
            .filter((feed) => isFeedFresh(feed, now, settings))
            .map((f) => f.events),
        )
  const blocked = union(...input.blocked.map((feed) => feed.events))

  const occupied = occupiedIntervals(location.id, input.commitments, now, settings)

  return clip(subtract(subtract(available, blocked), occupied), window)
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b)
}

interface RoomCandidate {
  studioId: string
  roomId: string
  free: Interval[]
}

function roomCandidates(
  location: LocationInput,
  window: Interval,
  now: EpochMs,
  settings: AvailabilitySettings,
): RoomCandidate[] {
  const byPriority = <T extends { priority: number; id: string }>(a: T, b: T) =>
    a.priority - b.priority || a.id.localeCompare(b.id)
  return [...location.studios].sort(byPriority).flatMap((studio) =>
    [...studio.rooms].sort(byPriority).map((room) => ({
      studioId: studio.id,
      roomId: room.id,
      free: normalize(roomFreeIntervals(room, studio, location.timezone, window, now, settings)),
    })),
  )
}

/**
 * Requestable slots (Pflichtenheft, section 5):
 *
 *   Requestable(X) = (Available(X) − Blocked) ∩ ⋃ Free(room at X) − open requests − confirmed
 *
 * limited by lead time, booking horizon and the start-time grid. Pure function: everything,
 * including "now", comes in through `input`.
 */
export function computeSlots(input: AvailabilityInput): Slot[] {
  const { now, settings, durationMinutes } = input
  if (!(durationMinutes > 0) || !(settings.slotGridMinutes > 0)) {
    throw new RangeError('durationMinutes and slotGridMinutes must be positive')
  }
  const duration = durationMinutes * MINUTE
  const step = gcd(settings.slotGridMinutes, 15) * MINUTE

  const earliestStart = Math.max(input.range.start, now + settings.minLeadMinutes * MINUTE)
  const horizonEnd = now + settings.horizonDays * DAY
  // Slot starts lie in [earliestStart, range.end) and may equal the horizon itself.
  const lastStart = Math.min(input.range.end - 1, horizonEnd)
  if (lastStart < earliestStart) return []
  const window: Interval = { start: earliestStart, end: lastStart + duration }

  const slots: { slot: Slot; order: number }[] = []
  input.locations.forEach((location, order) => {
    const trainerFree = trainerFreeIntervals(location, input, window)
    if (trainerFree.length === 0) return
    const rooms = roomCandidates(location, window, now, settings)
    const anyRoomFree = union(...rooms.map((r) => r.free))

    for (const span of intersect(trainerFree, anyRoomFree)) {
      const firstTick = Math.ceil(span.start / step) * step
      for (
        let start = firstTick;
        start + duration <= span.end && start <= lastStart;
        start += step
      ) {
        // The grid applies to wall-clock time; zone offsets are multiples of 15 minutes.
        if (localMinuteOfDay(start, location.timezone) % settings.slotGridMinutes !== 0) continue
        const end = start + duration
        const room = rooms.find((r) => covers(r.free, start, end))
        if (!room) continue
        slots.push({
          slot: {
            start,
            end,
            locationId: location.id,
            studioId: room.studioId,
            roomId: room.roomId,
          },
          order,
        })
      }
    }
  })

  return slots.sort((a, b) => a.slot.start - b.slot.start || a.order - b.order).map((s) => s.slot)
}
