import { describe, expect, it } from 'vitest'
import {
  HOUR,
  expandOpeningHours,
  isValidTimeZone,
  localMinuteOfDay,
  offsetMs,
  toZonedParts,
  zonedToUtc,
} from '../src'
import { TZ, daily, zh } from './helpers'

describe('time zone conversion (Europe/Zurich)', () => {
  it('uses UTC+1 in winter and UTC+2 in summer', () => {
    expect(zonedToUtc(2026, 12, 9, 9, 0, TZ)).toBe(Date.UTC(2026, 11, 9, 8, 0))
    expect(zonedToUtc(2026, 7, 1, 9, 0, TZ)).toBe(Date.UTC(2026, 6, 1, 7, 0))
    expect(offsetMs(Date.UTC(2026, 11, 9, 12), TZ)).toBe(1 * HOUR)
    expect(offsetMs(Date.UTC(2026, 6, 1, 12), TZ)).toBe(2 * HOUR)
  })

  it('round-trips through wall-clock fields', () => {
    const instant = zh(2027, 3, 29, 14, 30)
    expect(toZonedParts(instant, TZ)).toEqual({
      year: 2027,
      month: 3,
      day: 29,
      hour: 14,
      minute: 30,
      second: 0,
    })
    expect(localMinuteOfDay(instant, TZ)).toBe(14 * 60 + 30)
  })

  it('spring forward (28 March 2027): 02:00–03:00 does not exist', () => {
    expect(zh(2027, 3, 28, 1, 59)).toBe(Date.UTC(2027, 2, 28, 0, 59))
    expect(zh(2027, 3, 28, 3, 0)).toBe(Date.UTC(2027, 2, 28, 1, 0))
    // A skipped wall-clock time maps one hour later.
    expect(zh(2027, 3, 28, 2, 30)).toBe(zh(2027, 3, 28, 3, 30))
  })

  it('fall back (25 October 2026): 02:00–03:00 exists twice', () => {
    expect(zh(2026, 10, 25, 1, 59)).toBe(Date.UTC(2026, 9, 24, 23, 59))
    expect(zh(2026, 10, 25, 3, 0)).toBe(Date.UTC(2026, 9, 25, 2, 0))
    // A repeated wall-clock time maps to its second occurrence (winter time).
    expect(zh(2026, 10, 25, 2, 30)).toBe(Date.UTC(2026, 9, 25, 1, 30))
  })

  it('hour 24 is midnight of the next day', () => {
    expect(zh(2026, 12, 9, 24, 0)).toBe(zh(2026, 12, 10, 0, 0))
  })
})

describe('expandOpeningHours', () => {
  it('produces one interval per matching weekday, clipped to the window', () => {
    // Mon 7 Dec 2026 12:00 – Wed 9 Dec 2026 09:00, open Tue + Wed 08:00–20:00
    const result = expandOpeningHours(
      [
        { weekday: 2, from: '08:00', to: '20:00' },
        { weekday: 3, from: '08:00', to: '20:00' },
      ],
      { start: zh(2026, 12, 7, 12), end: zh(2026, 12, 9, 9) },
      TZ,
    )
    expect(result).toEqual([
      { start: zh(2026, 12, 8, 8), end: zh(2026, 12, 8, 20) },
      { start: zh(2026, 12, 9, 8), end: zh(2026, 12, 9, 9) },
    ])
  })

  it('supports several periods per day and 24:00', () => {
    const result = expandOpeningHours(
      [
        { weekday: 3, from: '06:00', to: '12:00' },
        { weekday: 3, from: '18:00', to: '24:00' },
      ],
      { start: zh(2026, 12, 9), end: zh(2026, 12, 10) },
      TZ,
    )
    expect(result).toEqual([
      { start: zh(2026, 12, 9, 6), end: zh(2026, 12, 9, 12) },
      { start: zh(2026, 12, 9, 18), end: zh(2026, 12, 10, 0) },
    ])
  })

  it('keeps wall-clock opening times across the time change', () => {
    const result = expandOpeningHours(
      daily('08:00', '20:00'),
      { start: zh(2027, 3, 27), end: zh(2027, 3, 30) },
      TZ,
    )
    expect(result.map((i) => new Date(i.start).toISOString())).toEqual([
      '2027-03-27T07:00:00.000Z',
      '2027-03-28T06:00:00.000Z',
      '2027-03-29T06:00:00.000Z',
    ])
    expect(result.map((i) => (i.end - i.start) / HOUR)).toEqual([12, 12, 12])
  })

  it('a full day is 23 h in spring and 25 h in autumn', () => {
    const spring = expandOpeningHours(
      daily('00:00', '24:00'),
      { start: zh(2027, 3, 28), end: zh(2027, 3, 29) },
      TZ,
    )
    const autumn = expandOpeningHours(
      daily('00:00', '24:00'),
      { start: zh(2026, 10, 25), end: zh(2026, 10, 26) },
      TZ,
    )
    expect(spring.map((i) => (i.end - i.start) / HOUR)).toEqual([23])
    expect(autumn.map((i) => (i.end - i.start) / HOUR)).toEqual([25])
  })

  it('rejects invalid clock times', () => {
    const window = { start: zh(2026, 12, 9), end: zh(2026, 12, 10) }
    expect(() => expandOpeningHours([{ weekday: 3, from: '8', to: '20:00' }], window, TZ)).toThrow()
    expect(() =>
      expandOpeningHours([{ weekday: 3, from: '08:00', to: '24:30' }], window, TZ),
    ).toThrow()
  })
})

describe('isValidTimeZone', () => {
  it('accepts IANA names and rejects everything else', () => {
    expect(isValidTimeZone('Europe/Zurich')).toBe(true)
    expect(isValidTimeZone('America/New_York')).toBe(true)
    expect(isValidTimeZone('UTC')).toBe(true)
    expect(isValidTimeZone('W. Europe Standard Time')).toBe(false)
    expect(isValidTimeZone('Europe/Atlantis')).toBe(false)
    expect(isValidTimeZone('')).toBe(false)
  })
})
