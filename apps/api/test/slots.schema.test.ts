import { describe, expect, it } from 'vitest'
import { slotsQuerySchema } from '../src/routes/slots.schema'

describe('slotsQuerySchema', () => {
  it('splits the comma-separated locations', () => {
    const result = slotsQuerySchema.parse({ locations: 'zug, zuerich,', offer: 'assessment' })
    expect(result.locations).toEqual(['zug', 'zuerich'])
    expect(result.offer).toBe('assessment')
  })

  it('leaves locations undefined when omitted', () => {
    expect(slotsQuerySchema.parse({ offer: 'einzelstunde' }).locations).toBe(undefined)
  })

  it('requires an offer and rejects malformed slugs', () => {
    expect(slotsQuerySchema.safeParse({ locations: 'zug' }).success).toBe(false)
    expect(slotsQuerySchema.safeParse({ offer: 'Einzel Stunde' }).success).toBe(false)
    expect(
      slotsQuerySchema.safeParse({ offer: 'assessment', locations: 'zug,<script>' }).success,
    ).toBe(false)
  })
})
