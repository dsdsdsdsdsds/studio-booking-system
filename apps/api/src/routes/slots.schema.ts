import { z } from 'zod'

const slug = /^[a-z0-9][a-z0-9-]*$/

/** Query of `GET /v1/slots`. Range bounds are checked in the service (time zone needed). */
export const slotsQuerySchema = z.object({
  locations: z
    .string()
    .optional()
    .transform((value) =>
      value === undefined
        ? undefined
        : value
            .split(',')
            .map((part) => part.trim())
            .filter((part) => part.length > 0),
    )
    .pipe(z.array(z.string().regex(slug, 'invalid location')).max(20).optional()),
  offer: z.string().regex(slug, 'invalid offer'),
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
  /** Language of translated texts; unknown values fall back to English. */
  locale: z.string().max(20).optional(),
})

export type SlotsQueryInput = z.infer<typeof slotsQuerySchema>
