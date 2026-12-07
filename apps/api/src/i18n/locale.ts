/** Languages of the form, the e-mails and the operator pages. English is the default. */
export const LOCALES = ['en', 'de'] as const
export type Locale = (typeof LOCALES)[number]
export const DEFAULT_LOCALE: Locale = 'en'

/** `de-CH` → `de`; anything unknown or missing → the default. */
export function resolveLocale(value: string | null | undefined): Locale {
  const language = value?.trim().toLowerCase().split(/[-_]/)[0]
  return LOCALES.find((locale) => locale === language) ?? DEFAULT_LOCALE
}

/** Translations of a text kept in the database; the base text is used where one is missing. */
export type Translations = Partial<Record<Locale, string>>

export function localized(
  base: string,
  translations: Translations | null | undefined,
  locale: Locale,
): string {
  const translated = translations?.[locale]
  return translated !== undefined && translated.trim() !== '' ? translated : base
}
