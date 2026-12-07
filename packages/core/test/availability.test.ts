import { describe, expect, it } from 'vitest'
import { DAY, DEFAULT_SETTINGS, HOUR, MINUTE, computeSlots, isFreeOfCommitments } from '../src'
import type { Commitment } from '../src'
import { NOW, daily, feed, input, iv, location, room, starts, zh } from './helpers'

// Wednesday, 9 December 2026 – two days after NOW.
const wed = (hour: number, minute = 0) => zh(2026, 12, 9, hour, minute)
const availableWed = (from: number, to: number) => [feed([iv(wed(from), wed(to))])]
/** Open requests hold their slot until they expire (optional rule). */
const holding = { ...DEFAULT_SETTINGS, pendingRequestsBlock: true }

describe('computeSlots – basics', () => {
  it('offers slots where the trainer is available and the room is free', () => {
    const slots = computeSlots(
      input({ locations: [location('zug', { availability: availableWed(9, 12) })] }),
    )
    expect(starts(slots)).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00'])
    expect(slots[0]).toEqual({
      start: wed(9),
      end: wed(10),
      locationId: 'zug',
      studioId: 'zug-studio',
      roomId: 'zug-room',
    })
  })

  it('uses the duration of the offer (assessment 90 min)', () => {
    const slots = computeSlots(
      input({
        durationMinutes: 90,
        locations: [location('zug', { availability: availableWed(9, 12) })],
      }),
    )
    expect(starts(slots)).toEqual(['09:00', '09:30', '10:00', '10:30'])
    expect(slots.every((s) => s.end - s.start === 90 * MINUTE)).toBe(true)
  })

  it('starts only on the full or half hour', () => {
    const slots = computeSlots(
      input({
        locations: [location('zug', { availability: [feed([iv(wed(9, 10), wed(11, 10))])] })],
      }),
    )
    expect(starts(slots)).toEqual(['09:30', '10:00'])
  })

  it('returns nothing without availability, without studios or without locations', () => {
    expect(computeSlots(input({ locations: [location('zug')] }))).toEqual([])
    expect(
      computeSlots(
        input({ locations: [location('zug', { availability: availableWed(9, 12), studios: [] })] }),
      ),
    ).toEqual([])
    expect(computeSlots(input())).toEqual([])
  })

  it('rejects a non-positive duration', () => {
    expect(() => computeSlots(input({ durationMinutes: 0 }))).toThrow()
  })
})

describe('computeSlots – rooms and studios', () => {
  it('limits to the opening hours of the studio', () => {
    const slots = computeSlots(
      input({ locations: [location('zug', { availability: availableWed(6, 10) })] }),
    )
    expect(starts(slots)).toEqual(['08:00', '08:30', '09:00'])
  })

  it('removes occupancies of a busy feed', () => {
    const slots = computeSlots(
      input({
        locations: [
          location('zug', {
            availability: availableWed(9, 12),
            studios: [
              {
                id: 'mojo',
                priority: 1,
                openingHours: daily('08:00', '20:00'),
                rooms: [room('a', { feed: feed([iv(wed(10), wed(11))]) })],
              },
            ],
          }),
        ],
      }),
    )
    expect(starts(slots)).toEqual(['09:00', '11:00'])
  })

  it('treats a free-window feed as the free time itself', () => {
    const slots = computeSlots(
      input({
        locations: [
          location('zug', {
            availability: availableWed(8, 20),
            studios: [
              {
                id: 'mojo',
                priority: 1,
                // No opening hours needed for release windows.
                openingHours: [],
                rooms: [room('a', { semantics: 'free', feed: feed([iv(wed(14), wed(16))]) })],
              },
            ],
          }),
        ],
      }),
    )
    expect(starts(slots)).toEqual(['14:00', '14:30', '15:00'])
  })

  it('a studio is free if at least one room is free (OR over rooms)', () => {
    const slots = computeSlots(
      input({
        locations: [
          location('zug', {
            availability: availableWed(9, 11),
            studios: [
              {
                id: 'mojo',
                priority: 1,
                openingHours: daily('08:00', '20:00'),
                rooms: [
                  room('a', { priority: 1, feed: feed([iv(wed(8), wed(20))]) }),
                  room('b', { priority: 2 }),
                ],
              },
            ],
          }),
        ],
      }),
    )
    expect(starts(slots)).toEqual(['09:00', '09:30', '10:00'])
    expect(slots.every((s) => s.roomId === 'b')).toBe(true)
  })

  it('picks the room with the highest priority among the free ones', () => {
    const slots = computeSlots(
      input({
        locations: [
          location('zug', {
            availability: availableWed(9, 11),
            studios: [
              {
                id: 'mojo',
                priority: 1,
                openingHours: daily('08:00', '20:00'),
                rooms: [
                  room('b', { priority: 2 }),
                  room('a', { priority: 1, feed: feed([iv(wed(9), wed(10))]) }),
                ],
              },
            ],
          }),
        ],
      }),
    )
    expect(slots.map((s) => [starts([s])[0], s.roomId])).toEqual([
      ['09:00', 'b'],
      ['09:30', 'b'],
      ['10:00', 'a'],
    ])
  })

  it('needs ONE room for the whole duration – two half-free rooms do not add up', () => {
    const slots = computeSlots(
      input({
        locations: [
          location('zug', {
            availability: availableWed(9, 12),
            studios: [
              {
                id: 'mojo',
                priority: 1,
                openingHours: daily('08:00', '20:00'),
                rooms: [
                  room('a', { priority: 1, feed: feed([iv(wed(10), wed(12))]) }),
                  room('b', { priority: 2, feed: feed([iv(wed(9), wed(10))]) }),
                ],
              },
            ],
          }),
        ],
      }),
    )
    expect(slots.map((s) => [starts([s])[0], s.roomId])).toEqual([
      ['09:00', 'a'],
      ['10:00', 'b'],
      ['10:30', 'b'],
      ['11:00', 'b'],
    ])
  })

  it('a location is free if at least one studio is free (OR over studios, by priority)', () => {
    const slots = computeSlots(
      input({
        locations: [
          location('zuerich', {
            availability: availableWed(9, 11),
            studios: [
              {
                id: 'second',
                priority: 2,
                openingHours: daily('08:00', '20:00'),
                rooms: [room('s-1')],
              },
              {
                id: 'first',
                priority: 1,
                openingHours: daily('10:00', '20:00'),
                rooms: [room('f-1')],
              },
            ],
          }),
        ],
      }),
    )
    expect(slots.map((s) => [starts([s])[0], s.studioId, s.roomId])).toEqual([
      ['09:00', 'second', 's-1'],
      ['09:30', 'second', 's-1'],
      ['10:00', 'first', 'f-1'],
    ])
  })
})

describe('computeSlots – stale or missing feeds', () => {
  const withRoomFeed = (roomFeed: ReturnType<typeof feed> | null) =>
    input({
      locations: [
        location('zug', {
          availability: availableWed(9, 11),
          studios: [
            {
              id: 'mojo',
              priority: 1,
              openingHours: daily('08:00', '20:00'),
              rooms: [room('a', { feed: roomFeed })],
            },
          ],
        }),
      ],
    })

  it('accepts a feed that is exactly 1 h old', () => {
    expect(computeSlots(withRoomFeed(feed([], NOW - HOUR)))).toHaveLength(3)
  })

  it('treats a feed older than 1 h as occupied', () => {
    expect(computeSlots(withRoomFeed(feed([], NOW - HOUR - 1)))).toEqual([])
  })

  it('treats an unreachable, never fetched or missing feed as occupied', () => {
    expect(computeSlots(withRoomFeed({ ok: false, fetchedAt: NOW, events: [] }))).toEqual([])
    expect(computeSlots(withRoomFeed(feed([], null)))).toEqual([])
    expect(computeSlots(withRoomFeed(null))).toEqual([])
  })

  it('applies to release-window feeds as well', () => {
    const slots = computeSlots(
      input({
        locations: [
          location('zug', {
            availability: availableWed(9, 11),
            studios: [
              {
                id: 'mojo',
                priority: 1,
                openingHours: [],
                rooms: [
                  room('a', {
                    semantics: 'free',
                    feed: feed([iv(wed(9), wed(11))], NOW - 2 * HOUR),
                  }),
                ],
              },
            ],
          }),
        ],
      }),
    )
    expect(slots).toEqual([])
  })

  it('falls back to another room with a fresh feed', () => {
    const slots = computeSlots(
      input({
        locations: [
          location('zug', {
            availability: availableWed(9, 11),
            studios: [
              {
                id: 'mojo',
                priority: 1,
                openingHours: daily('08:00', '20:00'),
                rooms: [
                  room('a', { priority: 1, feed: feed([], NOW - 2 * HOUR) }),
                  room('b', { priority: 2 }),
                ],
              },
            ],
          }),
        ],
      }),
    )
    expect(slots.map((s) => s.roomId)).toEqual(['b', 'b', 'b'])
  })

  it('ignores a stale own availability calendar', () => {
    const slots = computeSlots(
      input({
        locations: [
          location('zug', { availability: [feed([iv(wed(9), wed(11))], NOW - 2 * HOUR)] }),
        ],
      }),
    )
    expect(slots).toEqual([])
  })

  it('offers nothing while a «blocked» calendar is stale', () => {
    const slots = computeSlots(
      input({
        locations: [location('zug', { availability: availableWed(9, 11) })],
        blocked: [feed([], NOW - 2 * HOUR)],
      }),
    )
    expect(slots).toEqual([])
  })
})

describe('computeSlots – blockings, open requests and confirmed appointments', () => {
  const zug = () => location('zug', { availability: availableWed(9, 12) })

  it('blocking always wins over availability', () => {
    const slots = computeSlots(
      input({ locations: [zug()], blocked: [feed([iv(wed(9, 30), wed(11))])] }),
    )
    expect(starts(slots)).toEqual(['11:00'])
  })

  it('an open request blocks its slot provisionally', () => {
    const pending: Commitment = {
      locationId: 'zug',
      start: wed(10),
      end: wed(11),
      kind: 'pending',
      expiresAt: NOW + HOUR,
    }
    const slots = computeSlots(
      input({ settings: holding, locations: [zug()], commitments: [pending] }),
    )
    // No set-up buffer: appointments may follow each other directly.
    expect(starts(slots)).toEqual(['09:00', '11:00'])
  })

  it('by default an open request does not block: only the confirmation does', () => {
    expect(DEFAULT_SETTINGS.pendingRequestsBlock).toBe(false)
    const pending: Commitment = {
      locationId: 'zug',
      start: wed(10),
      end: wed(11),
      kind: 'pending',
      expiresAt: NOW + HOUR,
    }
    const open = computeSlots(input({ locations: [zug()], commitments: [pending] }))
    expect(starts(open)).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00'])

    const confirmed = computeSlots(
      input({ locations: [zug()], commitments: [{ ...pending, kind: 'confirmed' }] }),
    )
    expect(starts(confirmed)).toEqual(['09:00', '11:00'])
  })

  it('an expired request no longer blocks', () => {
    const expired: Commitment = {
      locationId: 'zug',
      start: wed(10),
      end: wed(11),
      kind: 'pending',
      expiresAt: NOW,
    }
    const slots = computeSlots(
      input({ settings: holding, locations: [zug()], commitments: [expired] }),
    )
    expect(starts(slots)).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00'])
  })

  it('a confirmed appointment blocks its slot', () => {
    const confirmed: Commitment = {
      locationId: 'zug',
      start: wed(9),
      end: wed(10, 30),
      kind: 'confirmed',
    }
    const slots = computeSlots(input({ locations: [zug()], commitments: [confirmed] }))
    expect(starts(slots)).toEqual(['10:30', '11:00'])
  })
})

describe('computeSlots – travel time between locations', () => {
  const zug = () => location('zug', { availability: availableWed(8, 16) })
  const zuerich = () => location('zuerich', { availability: availableWed(8, 16) })
  const inZuerich: Commitment = {
    locationId: 'zuerich',
    start: wed(11),
    end: wed(12),
    kind: 'confirmed',
  }

  it('keeps 2 h before and after an appointment at another location', () => {
    const slots = computeSlots(input({ locations: [zug()], commitments: [inZuerich] }))
    // 08:00–09:00 ends exactly 2 h before 11:00; 14:00 starts exactly 2 h after 12:00.
    expect(starts(slots)).toEqual(['08:00', '14:00', '14:30', '15:00'])
  })

  it('needs no buffer at the same location', () => {
    const slots = computeSlots(input({ locations: [zuerich()], commitments: [inZuerich] }))
    expect(starts(slots)).toEqual([
      ...['08:00', '08:30', '09:00', '09:30', '10:00'],
      ...['12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00'],
    ])
  })

  it('applies to open requests as well, if they are set to hold their slot', () => {
    const pending: Commitment = { ...inZuerich, kind: 'pending', expiresAt: NOW + HOUR }
    const slots = computeSlots(
      input({ settings: holding, locations: [zug()], commitments: [pending] }),
    )
    expect(starts(slots)).toEqual(['08:00', '14:00', '14:30', '15:00'])

    // Default: an open request elsewhere needs no travel buffer either.
    const free = computeSlots(input({ locations: [zug()], commitments: [pending] }))
    expect(free.length).toBeGreaterThan(slots.length)
  })

  it('uses the configured buffer', () => {
    const slots = computeSlots(
      input({
        locations: [zug()],
        commitments: [inZuerich],
        settings: { ...DEFAULT_SETTINGS, travelBufferMinutes: 60 },
      }),
    )
    expect(starts(slots)).toEqual([
      ...['08:00', '08:30', '09:00'],
      ...['13:00', '13:30', '14:00', '14:30', '15:00'],
    ])
  })

  it('allows both locations on the same day and labels every slot with its location', () => {
    const slots = computeSlots(
      input({
        locations: [
          location('zug', { availability: availableWed(8, 10) }),
          location('zuerich', { availability: availableWed(9, 11) }),
        ],
      }),
    )
    expect(slots.map((s) => `${starts([s])[0]} ${s.locationId}`)).toEqual([
      '08:00 zug',
      '08:30 zug',
      '09:00 zug',
      '09:00 zuerich',
      '09:30 zuerich',
      '10:00 zuerich',
    ])
  })
})

describe('computeSlots – lead time, horizon and range', () => {
  it('offers the first slot exactly 24 h from now', () => {
    // NOW is Monday 08:00, available Tuesday 07:00–10:00, studio open from 06:00.
    const slots = computeSlots(
      input({
        locations: [
          location('zug', {
            availability: [feed([iv(zh(2026, 12, 8, 7), zh(2026, 12, 8, 10))])],
            studios: [
              {
                id: 'mojo',
                priority: 1,
                openingHours: daily('06:00', '22:00'),
                rooms: [room('a')],
              },
            ],
          }),
        ],
      }),
    )
    expect(starts(slots)).toEqual(['08:00', '08:30', '09:00'])
    expect(slots[0]!.start).toBe(NOW + 24 * HOUR)
  })

  it('respects a different lead time', () => {
    const slots = computeSlots(
      input({
        settings: { ...DEFAULT_SETTINGS, minLeadMinutes: 48 * 60 + 90 },
        locations: [location('zug', { availability: availableWed(8, 12) })],
      }),
    )
    expect(starts(slots)).toEqual(['09:30', '10:00', '10:30', '11:00'])
  })

  it('offers slots up to 6 weeks ahead (start may equal the horizon)', () => {
    const horizon = NOW + 42 * DAY // Monday 18 January 2027, 08:00
    const slots = computeSlots(
      input({
        locations: [
          location('zug', {
            availability: [feed([iv(horizon - HOUR, horizon + 3 * HOUR)])],
            studios: [
              {
                id: 'mojo',
                priority: 1,
                openingHours: daily('06:00', '22:00'),
                rooms: [room('a')],
              },
            ],
          }),
        ],
      }),
    )
    expect(slots.map((s) => s.start)).toEqual([horizon - HOUR, horizon - 30 * MINUTE, horizon])
  })

  it('respects a different horizon', () => {
    const slots = computeSlots(
      input({
        settings: { ...DEFAULT_SETTINGS, horizonDays: 1 },
        locations: [location('zug', { availability: availableWed(8, 12) })],
      }),
    )
    expect(slots).toEqual([])
  })

  it('returns only slots starting inside the requested range (end exclusive)', () => {
    const slots = computeSlots(
      input({
        range: iv(wed(10), wed(11)),
        locations: [location('zug', { availability: availableWed(8, 16) })],
      }),
    )
    expect(starts(slots)).toEqual(['10:00', '10:30'])
  })

  it('returns nothing for a range in the past or an empty range', () => {
    const zug = location('zug', { availability: availableWed(8, 16) })
    expect(computeSlots(input({ range: iv(NOW - DAY, NOW), locations: [zug] }))).toEqual([])
    expect(computeSlots(input({ range: iv(wed(10), wed(10)), locations: [zug] }))).toEqual([])
  })
})

describe('computeSlots – daylight saving time', () => {
  const nightOwl = (day: [number, number, number]) => {
    const [y, m, d] = day
    return location('zug', {
      availability: [feed([iv(zh(y, m, d - 1, 23), zh(y, m, d, 7))], zh(y, m, d - 5, 12))],
      studios: [
        {
          id: 'mojo',
          priority: 1,
          openingHours: daily('00:00', '06:00'),
          rooms: [room('a', { feed: feed([], zh(y, m, d - 5, 12)) })],
        },
      ],
    })
  }

  it('last Sunday in March: skips the missing hour', () => {
    const now = zh(2027, 3, 23, 12)
    const slots = computeSlots(
      input({ now, range: iv(now, now + 30 * DAY), locations: [nightOwl([2027, 3, 28])] }),
    )
    expect(starts(slots)).toEqual([
      ...['00:00', '00:30', '01:00', '01:30'],
      ...['03:00', '03:30', '04:00', '04:30', '05:00'],
    ])
    // 01:30 + 60 min ends at 03:30 summer time: still 60 real minutes.
    expect(slots.every((s) => s.end - s.start === HOUR)).toBe(true)
    expect(new Date(slots[3]!.start).toISOString()).toBe('2027-03-28T00:30:00.000Z')
    expect(new Date(slots[4]!.start).toISOString()).toBe('2027-03-28T01:00:00.000Z')
  })

  it('last Sunday in October: offers the repeated hour twice', () => {
    const now = zh(2026, 10, 20, 12)
    const slots = computeSlots(
      input({ now, range: iv(now, now + 30 * DAY), locations: [nightOwl([2026, 10, 25])] }),
    )
    expect(starts(slots)).toEqual([
      ...['00:00', '00:30', '01:00', '01:30'],
      ...['02:00', '02:30', '02:00', '02:30'],
      ...['03:00', '03:30', '04:00', '04:30', '05:00'],
    ])
    expect(new Set(slots.map((s) => s.start)).size).toBe(13)
  })

  it('a 09:00 slot is 08:00 UTC before and 07:00 UTC after the change', () => {
    const now = zh(2027, 3, 23, 12)
    const slots = computeSlots(
      input({
        now,
        range: iv(now, now + 30 * DAY),
        durationMinutes: 90,
        locations: [
          location('zug', {
            availability: [
              feed(
                [
                  iv(zh(2027, 3, 27, 9), zh(2027, 3, 27, 10, 30)),
                  iv(zh(2027, 3, 29, 9), zh(2027, 3, 29, 10, 30)),
                ],
                now,
              ),
            ],
            studios: [
              {
                id: 'mojo',
                priority: 1,
                openingHours: daily('08:00', '20:00'),
                rooms: [room('a', { feed: feed([], now) })],
              },
            ],
          }),
        ],
      }),
    )
    expect(slots.map((s) => new Date(s.start).toISOString())).toEqual([
      '2027-03-27T08:00:00.000Z',
      '2027-03-29T07:00:00.000Z',
    ])
  })

  it('lead time is 24 real hours across the change', () => {
    // Saturday 27 March 2027, 10:00 winter time → earliest start Sunday 11:00 summer time.
    const now = zh(2027, 3, 27, 10)
    const slots = computeSlots(
      input({
        now,
        range: iv(now, now + 30 * DAY),
        locations: [
          location('zug', {
            availability: [feed([iv(zh(2027, 3, 28, 9), zh(2027, 3, 28, 13))], now)],
            studios: [
              {
                id: 'mojo',
                priority: 1,
                openingHours: daily('08:00', '20:00'),
                rooms: [room('a', { feed: feed([], now) })],
              },
            ],
          }),
        ],
      }),
    )
    expect(starts(slots)).toEqual(['11:00', '11:30', '12:00'])
  })
})

describe('computeSlots – availability mode «unless blocked»', () => {
  const unlessBlocked = { ...DEFAULT_SETTINGS, availabilityMode: 'unless_blocked' as const }
  const wednesday = iv(wed(0), wed(24))

  it('default mode «calendars» still needs an availability calendar', () => {
    expect(DEFAULT_SETTINGS.availabilityMode).toBe('calendars')
    expect(computeSlots(input({ range: wednesday, locations: [location('zug')] }))).toEqual([])
  })

  it('offers every free room time without any availability calendar', () => {
    const slots = computeSlots(
      input({ settings: unlessBlocked, range: wednesday, locations: [location('zug')] }),
    )
    // Opening hours 08:00–20:00, 60 min: first start 08:00, last start 19:00.
    expect(starts(slots)).toHaveLength(23)
    expect(starts(slots)[0]).toBe('08:00')
    expect(starts(slots).at(-1)).toBe('19:00')
  })

  it('still removes blockings, room occupancies and commitments', () => {
    const slots = computeSlots(
      input({
        settings: unlessBlocked,
        range: iv(wed(8), wed(14)),
        locations: [
          location('zug', {
            studios: [
              {
                id: 'zug-studio',
                priority: 1,
                openingHours: daily('08:00', '20:00'),
                rooms: [room('zug-room', { feed: feed([iv(wed(8), wed(9))]) })],
              },
            ],
          }),
        ],
        blocked: [feed([iv(wed(10), wed(11))])],
        commitments: [{ locationId: 'zug', start: wed(12), end: wed(13), kind: 'confirmed' }],
      }),
    )
    expect(starts(slots)).toEqual(['09:00', '11:00', '13:00', '13:30'])
  })

  it('keeps the travel buffer around appointments at another location', () => {
    const slots = computeSlots(
      input({
        settings: unlessBlocked,
        range: iv(wed(8), wed(15)),
        locations: [location('zug')],
        commitments: [{ locationId: 'zuerich', start: wed(10), end: wed(11), kind: 'confirmed' }],
      }),
    )
    // 2 h before 10:00 and after 11:00 are needed for travelling.
    expect(starts(slots)).toEqual(['13:00', '13:30', '14:00', '14:30'])
  })

  it('offers nothing while a «blocked» calendar is stale or unreachable', () => {
    for (const blocked of [
      feed([], NOW - 61 * MINUTE),
      { ok: false, fetchedAt: null, events: [] },
    ]) {
      const slots = computeSlots(
        input({
          settings: unlessBlocked,
          range: wednesday,
          locations: [location('zug')],
          blocked: [blocked],
        }),
      )
      expect(slots).toEqual([])
    }
  })

  it('ignores availability calendars, even stale ones', () => {
    const slots = computeSlots(
      input({
        settings: unlessBlocked,
        range: wednesday,
        locations: [
          location('zug', {
            availability: [feed([iv(wed(9), wed(10))]), feed([], NOW - 2 * HOUR)],
          }),
        ],
      }),
    )
    expect(starts(slots)).toHaveLength(23)
  })

  it('respects lead time and horizon', () => {
    const slots = computeSlots(input({ settings: unlessBlocked, locations: [location('zug')] }))
    expect(slots[0]?.start).toBe(NOW + 24 * HOUR)
    expect(slots.at(-1)!.start).toBeLessThanOrEqual(NOW + 42 * DAY)
  })

  it('follows the opening hours across the time change', () => {
    // Sunday, 28 March 2027: clocks go from 02:00 to 03:00.
    const slots = computeSlots(
      input({
        now: zh(2027, 3, 20, 8),
        settings: unlessBlocked,
        range: iv(zh(2027, 3, 28), zh(2027, 3, 29)),
        locations: [
          location('zug', {
            studios: [
              {
                id: 'zug-studio',
                priority: 1,
                openingHours: daily('00:00', '06:00'),
                rooms: [room('zug-room', { feed: feed([], zh(2027, 3, 20, 8)) })],
              },
            ],
          }),
        ],
      }),
    )
    // 02:00 and 02:30 do not exist; the 01:30 slot is 60 real minutes and ends at 03:30.
    expect(starts(slots)).toEqual([
      ...['00:00', '00:30', '01:00', '01:30'],
      ...['03:00', '03:30', '04:00', '04:30', '05:00'],
    ])
  })
})

describe('isFreeOfCommitments', () => {
  const candidate = { locationId: 'zug', start: wed(10), end: wed(11) }
  /** Hours may be given with halves (10.5 = 10:30). */
  const half = (hour: number) => wed(Math.floor(hour), (hour % 1) * 60)
  const at = (
    locationId: string,
    from: number,
    to: number,
    kind: Commitment['kind'] = 'confirmed',
  ) => ({ locationId, start: half(from), end: half(to), kind }) satisfies Commitment
  const free = (commitments: Commitment[], settings = DEFAULT_SETTINGS) =>
    isFreeOfCommitments(candidate, commitments, NOW, settings)

  it('is free without commitments and next to appointments at the same location', () => {
    expect(free([])).toBe(true)
    expect(free([at('zug', 9, 10), at('zug', 11, 12)])).toBe(true)
  })

  it('is not free if a confirmed appointment at the same location overlaps', () => {
    expect(free([at('zug', 10, 11)])).toBe(false)
    expect(free([at('zug', 9, 10.5)])).toBe(false)
    expect(free([at('zug', 10.5, 12)])).toBe(false)
  })

  it('needs the travel buffer to appointments at another location', () => {
    expect(free([at('zuerich', 7, 8)])).toBe(true) // ends 2 h before
    expect(free([at('zuerich', 7, 8.5)])).toBe(false)
    expect(free([at('zuerich', 13, 14)])).toBe(true) // starts 2 h after
    expect(free([at('zuerich', 12.5, 14)])).toBe(false)
    expect(free([at('zuerich', 12, 13)], { ...DEFAULT_SETTINGS, travelBufferMinutes: 60 })).toBe(
      true,
    )
  })

  it('ignores open requests unless they are set to hold their slot', () => {
    const pending = { ...at('zug', 10, 11, 'pending'), expiresAt: NOW + HOUR }
    expect(free([pending])).toBe(true)
    expect(free([pending], holding)).toBe(false)
    expect(free([{ ...pending, expiresAt: NOW }], holding)).toBe(true)
  })

  it('uses real time across the time change', () => {
    // Sunday, 25 October 2026: 02:00–03:00 exists twice, so 01:00–04:00 lasts four hours.
    const night = { locationId: 'zug', start: zh(2026, 10, 25, 4), end: zh(2026, 10, 25, 5) }
    const before: Commitment = {
      locationId: 'zuerich',
      start: zh(2026, 10, 25, 0),
      end: zh(2026, 10, 25, 1),
      kind: 'confirmed',
    }
    // By the clock only 3 h lie between 01:00 and 04:00, in real time 4 h: a 3.5 h buffer fits.
    const settings = { ...DEFAULT_SETTINGS, travelBufferMinutes: 210 }
    expect(isFreeOfCommitments(night, [before], zh(2026, 10, 20), settings)).toBe(true)
    expect(
      isFreeOfCommitments(night, [before], zh(2026, 10, 20), {
        ...settings,
        travelBufferMinutes: 241,
      }),
    ).toBe(false)
  })
})
