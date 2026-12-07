import { z } from 'zod'

const slug = /^[a-z0-9][a-z0-9-]*$/
/** Date-time with an explicit offset, so that the chosen instant is unambiguous. */
const DATE_TIME_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/
/** Digits with the usual separators; a leading `+` for the country code. */
const PHONE = /^\+?[0-9][0-9 ()/.-]{4,28}[0-9]$/
// No line breaks or other control characters in single-line fields (they end up in e-mails).
const singleLine = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^\P{Cc}*$/u, 'must not contain control characters')

/** Contact fields; the same rules apply when the operator enters them for a customer. */
export const nameField = singleLine(120).pipe(z.string().min(2, 'name is required'))
export const emailField = singleLine(254).pipe(z.string().email('invalid e-mail address'))
export const phoneField = singleLine(30).pipe(z.string().regex(PHONE, 'invalid phone number'))

/** Body of `POST /v1/requests` (Pflichtenheft K1–K7). */
export const requestBodySchema = z.object({
  location: z.string().regex(slug, 'invalid location'),
  offer: z.string().regex(slug, 'invalid offer'),
  /** `start` of the chosen slot as returned by `GET /v1/slots`. */
  start: z
    .string()
    .max(40)
    .regex(DATE_TIME_WITH_OFFSET, 'start must be an ISO date-time with offset')
    .transform((value) => Date.parse(value))
    .refine((value) => !Number.isNaN(value), 'start is not a valid date-time'),
  name: nameField,
  email: emailField,
  phone: phoneField,
  message: z.string().trim().max(2000).optional(),
  /** Language of the form; the customer's e-mails are written in it. Unknown → English. */
  locale: z.string().max(20).optional(),
  /** An AI assistant acting for the customer declares itself; shown to the operator. */
  submittedBy: z.enum(['person', 'assistant']).optional(),
  /** Consent to the privacy policy (K6); the form cannot be sent without it. */
  consent: z.literal(true, { errorMap: () => ({ message: 'consent is required' }) }),
  /** Honeypot (K7): hidden in the form, so only bots fill it in. */
  website: z.string().max(200).optional(),
})

export type RequestBody = z.infer<typeof requestBodySchema>
