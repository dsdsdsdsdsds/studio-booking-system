import { describe, expect, it } from 'vitest'
import { selectIntervals, sourceMeaning } from '../../src/calendar/events'
import type { CalendarEvent } from '../../src/calendar/events'
import { iv, wed, zh } from '../fixtures'

const event = (
  startHour: number,
  endHour: number,
  flags: Partial<CalendarEvent> = {},
): CalendarEvent => ({
  start: wed(startHour),
  end: wed(endHour),
  allDay: false,
  transparent: false,
  status: 'confirmed',
  ...flags,
})

const range = iv(zh(2026, 12, 7), zh(2026, 12, 14))
const events: CalendarEvent[] = [
  event(9, 10),
  event(10, 11, { status: 'cancelled' }),
  event(11, 12, { transparent: true }),
  event(13, 14, { status: 'tentative' }),
  { ...event(0, 24), allDay: true },
]

describe('sourceMeaning', () => {
  it('follows the feed semantics for rooms and the role for own calendars', () => {
    expect(sourceMeaning({ role: 'room', semantics: 'busy' })).toBe('busy')
    expect(sourceMeaning({ role: 'room', semantics: 'free' })).toBe('free')
    expect(sourceMeaning({ role: 'own_blocked', semantics: 'free' })).toBe('busy')
    expect(sourceMeaning({ role: 'own_availability', semantics: 'busy' })).toBe('free')
  })
})

describe('selectIntervals', () => {
  it('lets everything but cancelled events take time away in occupancy feeds', () => {
    for (const role of ['room', 'own_blocked'] as const) {
      expect(selectIntervals({ role, semantics: 'busy' }, events, range)).toEqual([
        iv(wed(0), wed(24)),
        iv(wed(9), wed(10)),
        iv(wed(11), wed(12)),
        iv(wed(13), wed(14)),
      ])
    }
  })

  it('offers time only for definite, timed, non-«free» events in release feeds', () => {
    expect(selectIntervals({ role: 'own_availability', semantics: 'busy' }, events, range)).toEqual(
      [iv(wed(9), wed(10))],
    )
    expect(selectIntervals({ role: 'room', semantics: 'free' }, events, range)).toEqual([
      iv(wed(9), wed(10)),
    ])
  })

  it('drops events outside the range and events without a duration', () => {
    const source = { role: 'room', semantics: 'busy' } as const
    expect(selectIntervals(source, [event(9, 10)], iv(wed(10), wed(12)))).toEqual([])
    expect(selectIntervals(source, [event(9, 9)], range)).toEqual([])
    expect(selectIntervals(source, [event(9, 11)], iv(wed(10), wed(12)))).toEqual([
      iv(wed(9), wed(11)),
    ])
  })
})
