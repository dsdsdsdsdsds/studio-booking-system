import type { CalendarSourceRole } from '../calendar/provider'
import { LOCALES } from '../i18n/locale'
import { isUsableIban } from '../payment/qr-bill'
import type { TenantConfig } from '../slots/repository'
import type { PaymentSettings } from '../payment/settings'
import type { AdminCalendarSource, AdminSettings, CalendarSourceInput } from './repository'

/** Form fields as text, the way a browser sends them and the page shows them again. */
export type FormValues = Record<string, string>

export type FieldError =
  | 'required'
  | 'url'
  | 'number'
  | 'iban'
  | 'vat_number'
  | 'vat_rate'
  | 'payee_first'
  | 'reminder'
  | 'calendar_url'
  | 'calendar_id'
  | 'choice'

export type FormResult<T> =
  { ok: true; value: T } | { ok: false; errors: Record<string, FieldError> }

type Errors = Record<string, FieldError>

const text = (values: FormValues, name: string): string => (values[name] ?? '').trim()
const orNull = (value: string): string | null => (value === '' ? null : value)

function finish<T>(errors: Errors, value: T): FormResult<T> {
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, value }
}

function webUrl(values: FormValues, name: string, errors: Errors): string | null {
  const value = text(values, name)
  if (value === '') return null
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.toString()
  } catch {
    // reported below
  }
  errors[name] = 'url'
  return null
}

function number(
  values: FormValues,
  name: string,
  errors: Errors,
  range: { min: number; max: number; integer?: boolean },
): number {
  const raw = text(values, name).replace(',', '.')
  const value = Number(raw)
  const valid =
    raw !== '' &&
    Number.isFinite(value) &&
    value >= range.min &&
    value <= range.max &&
    (range.integer === false || Number.isInteger(value))
  if (!valid) errors[name] = raw === '' ? 'required' : 'number'
  return valid ? value : 0
}

export function parseGeneral(
  values: FormValues,
): FormResult<Pick<AdminSettings, 'operatorLocale' | 'privacyUrl' | 'termsUrl'>> {
  const errors: Errors = {}
  const operatorLocale = LOCALES.find((l) => l === text(values, 'operatorLocale'))
  if (!operatorLocale) errors.operatorLocale = 'choice'
  return finish(errors, {
    operatorLocale: operatorLocale ?? 'en',
    privacyUrl: webUrl(values, 'privacyUrl', errors),
    termsUrl: webUrl(values, 'termsUrl', errors),
  })
}

export type RuleSettings = Pick<
  AdminSettings,
  | 'availabilityMode'
  | 'pendingRequestsBlock'
  | 'minLeadMinutes'
  | 'horizonDays'
  | 'travelBufferMinutes'
  | 'requestExpiryHours'
  | 'expiryReminderHours'
  | 'freeCancellationHours'
  | 'seriesCancellationDays'
>

export function parseRules(values: FormValues): FormResult<RuleSettings> {
  const errors: Errors = {}
  const mode = text(values, 'availabilityMode')
  if (mode !== 'calendars' && mode !== 'unless_blocked') errors.availabilityMode = 'choice'
  const leadHours = number(values, 'minLeadHours', errors, { min: 0, max: 336, integer: false })
  const requestExpiryHours = number(values, 'requestExpiryHours', errors, { min: 1, max: 168 })
  const expiryReminderHours = number(values, 'expiryReminderHours', errors, { min: 0, max: 167 })
  // A reminder that is not earlier than the deadline itself would never be sent.
  if (!errors.expiryReminderHours && !errors.requestExpiryHours) {
    if (expiryReminderHours >= requestExpiryHours) errors.expiryReminderHours = 'reminder'
  }
  return finish(errors, {
    availabilityMode: mode === 'unless_blocked' ? 'unless_blocked' : 'calendars',
    pendingRequestsBlock: text(values, 'pendingRequestsBlock') !== '',
    minLeadMinutes: Math.round(leadHours * 60),
    horizonDays: number(values, 'horizonDays', errors, { min: 1, max: 180 }),
    travelBufferMinutes: number(values, 'travelBufferMinutes', errors, { min: 0, max: 600 }),
    requestExpiryHours,
    expiryReminderHours,
    freeCancellationHours: number(values, 'freeCancellationHours', errors, { min: 0, max: 336 }),
    seriesCancellationDays: number(values, 'seriesCancellationDays', errors, { min: 0, max: 60 }),
  })
}

const VAT_NUMBER = /^CHE-?(\d{3})\.?(\d{3})\.?(\d{3})(?:\s*(MWST|TVA|IVA))?$/i

/**
 * Payee of the QR-bill: all of name, IBAN, postal code and town – or nothing at all (then no
 * bill is created). VAT number and rate belong together and need a payee. A ticked studio
 * (`collects_<id>`) charges its customers itself.
 */
export function parsePayment(
  values: FormValues,
  studioIds: readonly string[],
): FormResult<PaymentSettings> {
  const errors: Errors = {}
  const field = (name: string) => text(values, name)
  const payee = [
    'payeeName',
    'payeeIban',
    'payeeStreet',
    'payeeBuildingNumber',
    'payeePostalCode',
    'payeeCity',
  ]
  const wantsPayee = payee.some((name) => field(name) !== '')
  const wantsVat = field('vatNumber') !== '' || field('vatRatePercent') !== ''
  if (wantsPayee || wantsVat) {
    for (const name of ['payeeName', 'payeeIban', 'payeePostalCode', 'payeeCity']) {
      if (field(name) === '') errors[name] = wantsPayee ? 'required' : 'payee_first'
    }
  }
  if (field('payeeIban') !== '' && !isUsableIban(field('payeeIban'))) errors.payeeIban = 'iban'
  const country = field('payeeCountry').toUpperCase() || 'CH'
  if (!/^[A-Z]{2}$/.test(country)) errors.payeeCountry = 'choice'

  let vatNumber: string | null = null
  let vatRateBasisPoints: number | null = null
  if (wantsVat) {
    const match = VAT_NUMBER.exec(field('vatNumber'))
    if (!match) errors.vatNumber = field('vatNumber') === '' ? 'required' : 'vat_number'
    else vatNumber = `CHE-${match[1]}.${match[2]}.${match[3]} ${(match[4] ?? 'MWST').toUpperCase()}`
    const rate = Number(field('vatRatePercent').replace(',', '.').replace('%', '').trim())
    const basisPoints = Math.round(rate * 100)
    if (field('vatRatePercent') === '') errors.vatRatePercent = 'required'
    else if (!Number.isFinite(rate) || basisPoints <= 0 || basisPoints > 3000) {
      errors.vatRatePercent = 'vat_rate'
    } else vatRateBasisPoints = basisPoints
  }
  return finish(errors, {
    payeeName: orNull(field('payeeName')),
    payeeIban: orNull(field('payeeIban').replace(/\s+/g, ' ').toUpperCase()),
    payeeStreet: orNull(field('payeeStreet')),
    payeeBuildingNumber: orNull(field('payeeBuildingNumber')),
    payeePostalCode: orNull(field('payeePostalCode')),
    payeeCity: orNull(field('payeeCity')),
    payeeCountry: country,
    vatNumber,
    vatRateBasisPoints,
    studiosCollecting: studioIds.filter((id) => text(values, `collects_${id}`) !== ''),
  })
}

/** The stored payment settings as form fields. */
export function paymentToForm(settings: PaymentSettings): FormValues {
  return {
    payeeName: settings.payeeName ?? '',
    payeeIban: settings.payeeIban ?? '',
    payeeStreet: settings.payeeStreet ?? '',
    payeeBuildingNumber: settings.payeeBuildingNumber ?? '',
    payeePostalCode: settings.payeePostalCode ?? '',
    payeeCity: settings.payeeCity ?? '',
    payeeCountry: settings.payeeCountry,
    vatNumber: settings.vatNumber ?? '',
    vatRatePercent:
      settings.vatRateBasisPoints === null ? '' : String(settings.vatRateBasisPoints / 100),
    ...Object.fromEntries(settings.studiosCollecting.map((id) => [`collects_${id}`, 'on'])),
  }
}

/** The stored settings as form fields. */
export function settingsToForm(settings: AdminSettings): FormValues {
  return {
    operatorLocale: settings.operatorLocale,
    privacyUrl: settings.privacyUrl ?? '',
    termsUrl: settings.termsUrl ?? '',
    availabilityMode: settings.availabilityMode,
    pendingRequestsBlock: settings.pendingRequestsBlock ? 'on' : '',
    minLeadHours: String(settings.minLeadMinutes / 60),
    horizonDays: String(settings.horizonDays),
    travelBufferMinutes: String(settings.travelBufferMinutes),
    requestExpiryHours: String(settings.requestExpiryHours),
    expiryReminderHours: String(settings.expiryReminderHours),
    freeCancellationHours: String(settings.freeCancellationHours),
    seriesCancellationDays: String(settings.seriesCancellationDays),
  }
}

const TRI_STATE: Record<string, boolean | null> = { '': null, yes: true, no: false }
const OPTION_FIELDS = ['tentative', 'allDay', 'freeMarked', 'declined'] as const

/** Link of an iCal feed (`webcal://` is the same over https) or `null` if it is not one. */
function feedUrl(value: string): string | null {
  try {
    const url = new URL(value.replace(/^webcal:\/\//i, 'https://'))
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
    if (url.protocol === 'https:' || (url.protocol === 'http:' && local)) return url.toString()
  } catch {
    // not a URL
  }
  return null
}

/**
 * A calendar as entered in the form. The kind of calendar (`role`) is fixed by the page; when
 * editing, an empty link or ID keeps the stored one.
 */
export function parseCalendar(
  values: FormValues,
  role: CalendarSourceRole,
  config: TenantConfig,
  editing: boolean,
): FormResult<CalendarSourceInput> {
  const errors: Errors = {}
  const type = text(values, 'type')
  if (type !== 'ical' && type !== 'google') errors.type = 'choice'

  const given = text(values, 'externalRef')
  let externalRef: string | null = null
  if (given === '') {
    if (!editing) errors.externalRef = 'required'
  } else if (type === 'google') {
    if (/\s/.test(given) || given.length > 320) errors.externalRef = 'calendar_id'
    else externalRef = given
  } else {
    externalRef = given.length <= 2000 ? feedUrl(given) : null
    if (externalRef === null) errors.externalRef = 'calendar_url'
  }

  let roomId: string | null = null
  let locationId: string | null = null
  if (role === 'room') {
    const rooms = config.locations.flatMap((l) => l.studios.flatMap((s) => s.rooms))
    roomId = rooms.find((r) => r.id === text(values, 'roomId'))?.id ?? null
    if (roomId === null) errors.roomId = 'choice'
  } else if (role === 'own_availability' && text(values, 'locationId') !== '') {
    locationId = config.locations.find((l) => l.id === text(values, 'locationId'))?.id ?? null
    if (locationId === null) errors.locationId = 'choice'
  }

  const options = { tentative: null, allDay: null, freeMarked: null, declined: null } as Record<
    (typeof OPTION_FIELDS)[number],
    boolean | null
  >
  for (const name of OPTION_FIELDS) {
    const choice = TRI_STATE[text(values, name)]
    if (choice === undefined) errors[name] = 'choice'
    else options[name] = choice
  }

  return finish(errors, {
    role,
    roomId,
    locationId,
    type: type === 'google' ? 'google' : 'ical',
    externalRef,
    // Only a room calendar can consist of release windows; the trainer's own calendars cannot.
    semantics: role === 'room' && text(values, 'semantics') === 'free' ? 'free' : 'busy',
    options,
  })
}

/** A stored calendar as form fields; the link or ID is never put back into the page. */
export function calendarToForm(source: AdminCalendarSource): FormValues {
  const choice = (value: boolean | null) => (value === null ? '' : value ? 'yes' : 'no')
  return {
    type: source.type,
    externalRef: '',
    roomId: source.roomId ?? '',
    locationId: source.locationId ?? '',
    semantics: source.semantics,
    tentative: choice(source.options.tentative),
    allDay: choice(source.options.allDay),
    freeMarked: choice(source.options.freeMarked),
    declined: choice(source.options.declined),
  }
}

/** Enough of a link or ID to recognise it, never all of it. */
export function maskExternalRef(source: Pick<AdminCalendarSource, 'type' | 'externalRef'>): string {
  if (source.type === 'ical') {
    try {
      return `${new URL(source.externalRef).hostname}/…`
    } catch {
      return '…'
    }
  }
  const [name, domain] = source.externalRef.split('@')
  return domain ? `${(name ?? '').slice(0, 4)}…@${domain}` : `${source.externalRef.slice(0, 4)}…`
}
