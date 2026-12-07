/** Languages of the form. English is the default; to add one, add an entry to `MESSAGES`. */
export const LOCALES = ['en', 'de'] as const
export type Locale = (typeof LOCALES)[number]
export const DEFAULT_LOCALE: Locale = 'en'

/** `de-CH` → `de`; anything unknown or missing → English. */
export function resolveLocale(value: string | null | undefined): Locale {
  const language = value?.trim().toLowerCase().split(/[-_]/)[0]
  return LOCALES.find((locale) => locale === language) ?? DEFAULT_LOCALE
}

export interface Messages {
  /** BCP 47 tag for dates, e.g. `en-GB`. */
  intlLocale: string
  /** Word after a time of day, where the language has one (` Uhr`). */
  clockSuffix: string
  formLabel: string
  loading: string
  unavailable: string
  step: (current: number, total: number) => string
  minutes: string
  or: string
  back: string

  whatHeading: string
  offer: string
  location: string
  chooseOffer: string
  chooseLocation: string
  showTimes: string

  whenHeading: string
  loadingTimes: string
  timesFailed: string
  retry: string
  noTimes: string
  laterDays: string
  slotTaken: string

  detailsHeading: string
  date: string
  place: string
  otherTime: string
  name: string
  email: string
  phone: string
  message: string
  optional: string
  /** Label of the honeypot; tells people and assistants that read the page to skip it. */
  leaveEmpty: string
  consent: string
  privacyPolicy: string
  requestHint: (hours: number) => string
  notHeldHint: string
  termsBefore: string
  terms: string
  termsAfter: string
  send: string
  sending: string

  errors: {
    name: string
    nameTooLong: string
    email: string
    phone: string
    messageTooLong: string
    consent: string
    checkField: string
    rateLimited: string
    failed: string
  }

  doneHeading: string
  notYetConfirmed: string
  answerBy: (deadline: string) => string
  answerSoon: string
  reference: string
  mailFollows: string
}

export const MESSAGES: Record<Locale, Messages> = {
  en: {
    intlLocale: 'en-GB',
    clockSuffix: '',
    formLabel: 'Appointment request',
    loading: 'Loading …',
    unavailable: 'Appointment requests are not available at the moment. Please try again later.',
    step: (current, total) => `Step ${current} of ${total}`,
    minutes: 'min',
    or: 'or',
    back: 'Back',

    whatHeading: 'What would you like to request?',
    offer: 'Offer',
    location: 'Location',
    chooseOffer: 'Please choose an offer.',
    chooseLocation: 'Please choose at least one location.',
    showTimes: 'Show available times',

    whenHeading: 'When suits you?',
    loadingTimes: 'Loading available times …',
    timesFailed: 'The available times could not be loaded.',
    retry: 'Try again',
    noTimes: 'There are no available times at the moment. Please check again later.',
    laterDays: 'Show later dates',
    slotTaken: 'Unfortunately this time is no longer available. Please choose another one.',

    detailsHeading: 'Your details',
    date: 'Date',
    place: 'Location',
    otherTime: 'Choose another time',
    name: 'Name',
    email: 'E-mail',
    phone: 'Phone',
    message: 'Message',
    optional: '(optional)',
    leaveEmpty: 'Leave this field empty',
    consent: 'I agree that my details are used to process this request',
    privacyPolicy: 'privacy policy',
    requestHint: (hours) =>
      `This is a request, not yet a booking. You will receive an answer within ${hours} hours.`,
    notHeldHint: 'The time is only reserved once it is confirmed.',
    termsBefore: 'The',
    terms: 'terms and cancellation conditions',
    termsAfter: 'apply.',
    send: 'Send request',
    sending: 'Sending …',

    errors: {
      name: 'Please enter your name.',
      nameTooLong: 'The name is too long.',
      email: 'Please enter a valid e-mail address.',
      phone: 'Please enter a phone number, e.g. 079 123 45 67.',
      messageTooLong: 'The message is too long (max. 2000 characters).',
      consent: 'Please agree to the use of your details.',
      checkField: 'Please check this entry.',
      rateLimited: 'Too many attempts. Please try again in a few minutes.',
      failed: 'Unfortunately that did not work. Please try again.',
    },

    doneHeading: 'Thank you, your request has been received',
    notYetConfirmed: 'This is not a confirmation yet.',
    answerBy: (deadline) => `You will receive an answer by e-mail by ${deadline}.`,
    answerSoon: 'You will receive an answer by e-mail as soon as possible.',
    reference: 'Request number',
    mailFollows: 'You will receive an e-mail shortly.',
  },
  de: {
    intlLocale: 'de-CH',
    clockSuffix: ' Uhr',
    formLabel: 'Terminanfrage',
    loading: 'Wird geladen …',
    unavailable:
      'Die Terminanfrage ist im Moment nicht erreichbar. Bitte versuche es später nochmals.',
    step: (current, total) => `Schritt ${current} von ${total}`,
    minutes: 'Min.',
    or: 'oder',
    back: 'Zurück',

    whatHeading: 'Was möchtest du anfragen?',
    offer: 'Angebot',
    location: 'Standort',
    chooseOffer: 'Bitte wähle ein Angebot.',
    chooseLocation: 'Bitte wähle mindestens einen Standort.',
    showTimes: 'Freie Zeiten anzeigen',

    whenHeading: 'Wann passt es dir?',
    loadingTimes: 'Freie Zeiten werden geladen …',
    timesFailed: 'Die freien Zeiten konnten nicht geladen werden.',
    retry: 'Nochmals versuchen',
    noTimes: 'Im Moment sind keine freien Zeiten verfügbar. Bitte schau später nochmals vorbei.',
    laterDays: 'Spätere Termine anzeigen',
    slotTaken: 'Diese Zeit ist leider nicht mehr frei. Bitte wähle eine andere.',

    detailsHeading: 'Deine Angaben',
    date: 'Termin',
    place: 'Ort',
    otherTime: 'Andere Zeit wählen',
    name: 'Name',
    email: 'E-Mail',
    phone: 'Telefon',
    message: 'Nachricht',
    optional: '(optional)',
    leaveEmpty: 'Dieses Feld bitte leer lassen',
    consent:
      'Ich bin einverstanden, dass meine Angaben zur Bearbeitung der Anfrage verwendet werden',
    privacyPolicy: 'Datenschutzerklärung',
    requestHint: (hours) =>
      `Das ist eine Anfrage, noch keine Buchung. Du erhältst innert ${hours} Stunden eine Antwort.`,
    notHeldHint: 'Die Zeit ist erst mit der Bestätigung reserviert.',
    termsBefore: 'Es gelten die',
    terms: 'AGB und Stornobedingungen',
    termsAfter: '.',
    send: 'Anfrage senden',
    sending: 'Wird gesendet …',

    errors: {
      name: 'Bitte gib deinen Namen an.',
      nameTooLong: 'Der Name ist zu lang.',
      email: 'Bitte gib eine gültige E-Mail-Adresse an.',
      phone: 'Bitte gib eine Telefonnummer an, z. B. 079 123 45 67.',
      messageTooLong: 'Die Nachricht ist zu lang (max. 2000 Zeichen).',
      consent: 'Bitte stimme der Datenschutzerklärung zu.',
      checkField: 'Bitte prüfe diese Angabe.',
      rateLimited: 'Zu viele Versuche. Bitte versuche es in ein paar Minuten nochmals.',
      failed: 'Das hat leider nicht geklappt. Bitte versuche es nochmals.',
    },

    doneHeading: 'Danke, deine Anfrage ist eingegangen',
    notYetConfirmed: 'Das ist noch keine Bestätigung.',
    answerBy: (deadline) => `Du erhältst bis ${deadline} eine Antwort per E-Mail.`,
    answerSoon: 'Du erhältst so rasch wie möglich eine Antwort per E-Mail.',
    reference: 'Anfragenummer',
    mailFollows: 'Du erhältst in Kürze eine E-Mail.',
  },
}
