import { describe, expect, it } from 'vitest'
import { selectIntervals, sourceMeaning } from '../../src/calendar/events'
import type { CalendarEvent } from '../../src/calendar/events'
import type { CalendarEventOptions } from '../../src/calendar/provider'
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
  declined: false,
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

  describe('options per calendar', () => {
    const all: CalendarEvent[] = [...events, event(15, 16, { declined: true })]
    const blocking = { role: 'own_blocked', semantics: 'busy' } as const
    const offering = { role: 'own_availability', semantics: 'busy' } as const
    const options: CalendarEventOptions = {
      tentative: null,
      allDay: null,
      freeMarked: null,
      declined: null,
    }
    const hours = (source: Parameters<typeof selectIntervals>[0]) =>
      selectIntervals(source, all, range).map((i) => `${(i.start - wed(0)) / 3_600_000}`)

    it('without options: everything blocks, including declined invitations', () => {
      expect(hours(blocking)).toEqual(['0', '9', '11', '13', '15'])
      expect(hours({ ...blocking, options })).toEqual(['0', '9', '11', '13', '15'])
      expect(hours(offering)).toEqual(['9'])
      expect(hours({ ...offering, options })).toEqual(['9'])
    })

    it('each kind of event can be switched off in a blocking calendar', () => {
      expect(hours({ ...blocking, options: { ...options, allDay: false } })).toEqual([
        '9',
        '11',
        '13',
        '15',
      ])
      expect(hours({ ...blocking, options: { ...options, freeMarked: false } })).toEqual([
        '0',
        '9',
        '13',
        '15',
      ])
      expect(hours({ ...blocking, options: { ...options, tentative: false } })).toEqual([
        '0',
        '9',
        '11',
        '15',
      ])
      expect(hours({ ...blocking, options: { ...options, declined: false } })).toEqual([
        '0',
        '9',
        '11',
        '13',
      ])
    })

    it('each kind of event can be switched on in a releasing calendar', () => {
      expect(hours({ ...offering, options: { ...options, allDay: true } })).toEqual(['0', '9'])
      expect(hours({ ...offering, options: { ...options, freeMarked: true } })).toEqual(['9', '11'])
      expect(hours({ ...offering, options: { ...options, tentative: true } })).toEqual(['9', '13'])
      expect(hours({ ...offering, options: { ...options, declined: true } })).toEqual(['9', '15'])
    })

    it('an event with several properties needs all of them to count', () => {
      const allDayFree = [{ ...event(0, 24), allDay: true, transparent: true }]
      const only = (o: Partial<CalendarEventOptions>) =>
        selectIntervals({ ...blocking, options: { ...options, ...o } }, allDayFree, range).length
      expect(only({})).toBe(1)
      expect(only({ freeMarked: false })).toBe(0)
      expect(only({ allDay: false })).toBe(0)
    })

    it('cancelled events never count, whatever the options', () => {
      const cancelled = [event(9, 10, { status: 'cancelled' })]
      const everything = { tentative: true, allDay: true, freeMarked: true, declined: true }
      expect(selectIntervals({ ...blocking, options: everything }, cancelled, range)).toEqual([])
    })
  })
})
