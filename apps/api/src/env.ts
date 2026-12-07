import { z } from 'zod'

/** `.env` files often contain `KEY=` for unset values; treat that like a missing variable. */
const optionalSecret = z
  .string()
  .optional()
  .transform((value) => (value === undefined || value.trim() === '' ? undefined : value))

function optionalNumber(schema: z.ZodNumber, fallback: number) {
  return z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().pipe(schema).default(fallback),
  )
}

const envObject = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(3000),
  TENANT_SLUG: z.string().min(1).default('default'),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0),
    ),
  /**
   * `live` = Google Calendar and iCal feeds, `fixture` = made-up data for development.
   * Anything else is the safe default: every calendar is unreachable, no slots are offered.
   */
  CALENDAR_PROVIDER: z
    .string()
    .default('none')
    .transform((value): 'none' | 'fixture' | 'live' =>
      value === 'live' || value === 'fixture' ? value : 'none',
    ),
  /**
   * Header that carries the client address when the API runs behind a reverse proxy that sets it
   * (e.g. `x-forwarded-for`). Unset = use the address of the connection. Only set this behind a
   * trusted proxy: otherwise clients can forge the header and evade the rate limit.
   */
  CLIENT_IP_HEADER: optionalSecret,
  /**
   * `smtp` = send e-mails through `SMTP_URL`; anything else = `log`: e-mails are only printed to
   * the console (development).
   */
  MAIL_TRANSPORT: z
    .string()
    .default('log')
    .transform((value): 'log' | 'smtp' => (value === 'smtp' ? 'smtp' : 'log')),
  /** e.g. `smtps://user:password@smtp.example.com:465` */
  SMTP_URL: optionalSecret,
  /** Sender of all e-mails, e.g. `Studio <termine@example.com>`. */
  MAIL_FROM: optionalSecret,
  /** Where notifications about new requests are sent. */
  OPERATOR_EMAIL: optionalSecret.pipe(z.string().email().optional()),
  /** Public base URL of this API; the operator's links point here. */
  PUBLIC_API_URL: optionalSecret.pipe(z.string().url().optional()),
  /** Page with the request form, linked in refusals (optional). */
  BOOKING_PAGE_URL: optionalSecret.pipe(z.string().url().optional()),
  /** Secret that signs the operator's links; at least 32 characters. */
  LINK_SIGNING_SECRET: optionalSecret.pipe(z.string().min(32).optional()),
  GOOGLE_SERVICE_ACCOUNT_EMAIL: optionalSecret,
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: optionalSecret,
  // Far below the maximum feed age of 1 h, so that a cached feed never looks stale by itself.
  CALENDAR_CACHE_TTL_SECONDS: optionalNumber(z.number().int().min(0).max(900), 120),
  CALENDAR_FETCH_TIMEOUT_MS: optionalNumber(z.number().int().min(100).max(60_000), 10_000),
})

const REQUIRED_FOR_SMTP = [
  'SMTP_URL',
  'MAIL_FROM',
  'OPERATOR_EMAIL',
  'PUBLIC_API_URL',
  'LINK_SIGNING_SECRET',
] as const

// Real e-mails without sender, recipient or link secret would fail silently later: refuse to start.
const envSchema = envObject.superRefine((env, context) => {
  if (env.MAIL_TRANSPORT !== 'smtp') return
  for (const name of REQUIRED_FOR_SMTP) {
    if (env[name] === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: [name],
        message: `${name} is required with MAIL_TRANSPORT=smtp`,
      })
    }
  }
})

export type Env = z.infer<typeof envSchema>

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  return envSchema.parse(source)
}
