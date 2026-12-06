import { describe, expect, it } from 'vitest'
import { clip, covers, expand, intersect, normalize, subtract, union } from '../src'

describe('intervals', () => {
  it('normalize sorts, merges overlapping and touching intervals and drops empty ones', () => {
    expect(
      normalize([
        { start: 30, end: 40 },
        { start: 0, end: 10 },
        { start: 10, end: 20 },
        { start: 15, end: 18 },
        { start: 50, end: 50 },
      ]),
    ).toEqual([
      { start: 0, end: 20 },
      { start: 30, end: 40 },
    ])
  })

  it('union merges several sets', () => {
    expect(union([{ start: 0, end: 5 }], [{ start: 3, end: 9 }], [])).toEqual([
      { start: 0, end: 9 },
    ])
  })

  it('intersect keeps only common time', () => {
    expect(
      intersect(
        [
          { start: 0, end: 10 },
          { start: 20, end: 30 },
        ],
        [{ start: 5, end: 25 }],
      ),
    ).toEqual([
      { start: 5, end: 10 },
      { start: 20, end: 25 },
    ])
  })

  it('intersect of touching intervals is empty', () => {
    expect(intersect([{ start: 0, end: 10 }], [{ start: 10, end: 20 }])).toEqual([])
  })

  it('subtract cuts holes, edges and whole intervals', () => {
    expect(
      subtract(
        [
          { start: 0, end: 10 },
          { start: 20, end: 30 },
          { start: 40, end: 50 },
        ],
        [
          { start: -5, end: 2 },
          { start: 4, end: 6 },
          { start: 20, end: 30 },
          { start: 45, end: 99 },
        ],
      ),
    ).toEqual([
      { start: 2, end: 4 },
      { start: 6, end: 10 },
      { start: 40, end: 45 },
    ])
  })

  it('subtract with nothing to cut returns the normalized input', () => {
    expect(subtract([{ start: 0, end: 10 }], [])).toEqual([{ start: 0, end: 10 }])
  })

  it('clip limits to a window', () => {
    expect(clip([{ start: 0, end: 100 }], { start: 10, end: 20 })).toEqual([{ start: 10, end: 20 }])
  })

  it('covers requires one single interval containing the whole span', () => {
    const set = [
      { start: 0, end: 10 },
      { start: 12, end: 20 },
    ]
    expect(covers(set, 0, 10)).toBe(true)
    expect(covers(set, 5, 13)).toBe(false)
    expect(covers(set, 12, 21)).toBe(false)
  })

  it('expand widens on both sides', () => {
    expect(expand([{ start: 10, end: 20 }], 5)).toEqual([{ start: 5, end: 25 }])
  })
})
