import type { IsoWeekday, OpeningHours } from '@studio-booking/core'
import { LOCALES } from '../i18n/locale'
import type { Translations } from '../i18n/locale'
import type { LocationConfig, OfferConfig, RoomConfig, StudioConfig } from '../slots/repository'
import type { LocationInput, OfferInput, RoomInput, StudioInput } from './catalog'
import type { FormValues } from './forms'

export type CatalogError = 'required' | 'too_long' | 'url' | 'number' | 'hours' | 'price' | 'choice'
type Errors = Record<string, CatalogError>
export type CatalogResult<T> =
  { ok: true; value: T } | { ok: false; errors: Record<string, CatalogError> }

export const WEEKDAYS: IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7]

const text = (values: FormValues, name: string): string => (values[name] ?? '').trim()

function finish<T>(errors: Errors, value: T): CatalogResult<T> {
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, value }
}

function required(values: FormValues, name: string, errors: Errors, max = 100): string {
  const value = text(values, name)
  if (value === '') errors[name] = 'required'
  else if (value.length > max) errors[name] = 'too_long'
  return value
}

function optional(values: FormValues, name: string, errors: Errors, max = 200): string | null {
  const value = text(values, name)
  if (value.length > max) errors[name] = 'too_long'
  return value === '' ? null : value
}

function integer(values: FormValues, name: string, errors: Errors, min: number, max: number) {
  const raw = text(values, name)
  const value = Number(raw)
  if (raw === '') errors[name] = 'required'
  else if (!Number.isInteger(value) || value < min || value > max) errors[name] = 'number'
  return errors[name] ? min : value
}

/** One optional text per language, in fields `<name>_<locale>`. */
function translations(values: FormValues, name: string, errors: Errors, max: number): Translations {
  const result: Translations = {}
  for (const locale of LOCALES) {
    const value = optional(values, `${name}_${locale}`, errors, max)
    if (value !== null) result[locale] = value
  }
  return result
}

function translationFields(name: string, stored: Translations): FormValues {
  return Object.fromEntries(LOCALES.map((locale) => [`${name}_${locale}`, stored[locale] ?? '']))
}

const PERIOD = /^(\d{1,2})(?:[:.](\d{2}))?\s*(?:-|–|bis|to)\s*(\d{1,2})(?:[:.](\d{2}))?$/i

/**
 * Opening periods of one weekday as typed: `8-12, 14:00-20:00`; empty = closed.
 * `null` if it cannot be understood (never guessed: wrong hours would offer wrong times).
 */
export function parsePeriods(value: string, weekday: IsoWeekday): OpeningHours[] | null {
  const periods: OpeningHours[] = []
  for (const part of value.split(/[,;]/).map((p) => p.trim())) {
    if (part === '') continue
    const match = PERIOD.exec(part)
    if (!match) return null
    const [fromHour, fromMinute, toHour, toMinute] = [match[1], match[2], match[3], match[4]].map(
      (n) => Number(n ?? 0),
    ) as [number, number, number, number]
    const from = fromHour * 60 + fromMinute
    const to = toHour * 60 + toMinute
    if (fromMinute > 59 || toMinute > 59 || to > 24 * 60 || from >= to) return null
    const clock = (minutes: number) =>
      `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
    periods.push({ weekday, from: clock(from), to: clock(to) })
  }
  return periods.sort((a, b) => a.from.localeCompare(b.from))
}

export function formatPeriods(hours: readonly OpeningHours[], weekday: IsoWeekday): string {
  return hours
    .filter((h) => h.weekday === weekday)
    .sort((a, b) => a.from.localeCompare(b.from))
    .map((h) => `${h.from}–${h.to}`)
    .join(', ')
}

export function parseLocation(values: FormValues): CatalogResult<LocationInput> {
  const errors: Errors = {}
  const status = text(values, 'status')
  if (status !== 'active' && status !== 'in_preparation') errors.status = 'choice'
  return finish(errors, {
    name: required(values, 'name', errors),
    status: status === 'in_preparation' ? 'in_preparation' : 'active',
  })
}

export function locationToForm(location: LocationConfig): FormValues {
  return { name: location.name, status: location.status }
}

export function parseStudio(values: FormValues, locationId: string): CatalogResult<StudioInput> {
  const errors: Errors = {}
  const portal = text(values, 'bookingPortalUrl')
  let bookingPortalUrl: string | null = null
  if (portal !== '') {
    try {
      const url = new URL(portal)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('protocol')
      bookingPortalUrl = url.toString()
    } catch {
      errors.bookingPortalUrl = 'url'
    }
  }
  const system = text(values, 'bookingSystem')
  if (system !== 'ptminder' && system !== 'kenko' && system !== 'other') {
    errors.bookingSystem = 'choice'
  }
  const route = text(values, 'paymentRoute')
  if (route !== 'direct' && route !== 'via_studio') errors.paymentRoute = 'choice'
  const openingHours: OpeningHours[] = []
  for (const weekday of WEEKDAYS) {
    const periods = parsePeriods(text(values, `hours_${weekday}`), weekday)
    if (periods === null) errors[`hours_${weekday}`] = 'hours'
    else openingHours.push(...periods)
  }
  return finish(errors, {
    locationId,
    name: required(values, 'name', errors),
    address: optional(values, 'address', errors),
    areaDescription: optional(values, 'areaDescription', errors),
    areaDescriptionI18n: translations(values, 'areaDescription', errors, 200),
    bookingSystem: system === 'ptminder' || system === 'kenko' ? system : 'other',
    bookingPortalUrl,
    priority: integer(values, 'priority', errors, 1, 99),
    openingHours,
    paymentRoute: route === 'via_studio' ? 'via_studio' : 'direct',
  })
}

export function studioToForm(studio: StudioConfig | null): FormValues {
  return {
    name: studio?.name ?? '',
    address: studio?.address ?? '',
    areaDescription: studio?.areaDescription ?? '',
    ...translationFields('areaDescription', studio?.areaDescriptionI18n ?? {}),
    bookingSystem: studio?.bookingSystem ?? 'other',
    bookingPortalUrl: studio?.bookingPortalUrl ?? '',
    priority: String(studio?.priority ?? 1),
    paymentRoute: studio?.paymentRoute ?? 'direct',
    ...Object.fromEntries(
      WEEKDAYS.map((weekday) => [
        `hours_${weekday}`,
        formatPeriods(studio?.openingHours ?? [], weekday),
      ]),
    ),
  }
}

export function parseRoom(values: FormValues, studioId: string): CatalogResult<RoomInput> {
  const errors: Errors = {}
  return finish(errors, {
    studioId,
    name: required(values, 'name', errors),
    priority: integer(values, 'priority', errors, 1, 99),
  })
}

export function roomToForm(room: RoomConfig | null): FormValues {
  return { name: room?.name ?? '', priority: String(room?.priority ?? 1) }
}

export function parseOffer(values: FormValues): CatalogResult<OfferInput> {
  const errors: Errors = {}
  // `140`, `140.5`, `140.50` or with a comma; never more than two decimals.
  const price = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(text(values, 'price').replace(/^CHF\s*/i, ''))
  if (text(values, 'price') === '') errors.price = 'required'
  else if (!price) errors.price = 'price'
  return finish(errors, {
    name: required(values, 'name', errors),
    nameI18n: translations(values, 'name', errors, 100),
    durationMinutes: integer(values, 'durationMinutes', errors, 15, 480),
    priceRappen: price ? Number(price[1]) * 100 + Number((price[2] ?? '0').padEnd(2, '0')) : 0,
    bookable: text(values, 'bookable') !== '',
  })
}

export function offerToForm(offer: OfferConfig | null): FormValues {
  const rappen = offer?.priceRappen ?? 0
  return {
    name: offer?.name ?? '',
    ...translationFields('name', offer?.nameI18n ?? {}),
    durationMinutes: String(offer?.durationMinutes ?? 60),
    price: offer ? `${Math.floor(rappen / 100)}.${String(rappen % 100).padStart(2, '0')}` : '',
    bookable: !offer || offer.bookable ? 'on' : '',
  }
}
