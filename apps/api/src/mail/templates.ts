import { localized } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { MailKind, RequestRecord } from '../requests/repository'
import type { LocationConfig, OfferConfig, StudioConfig, TenantConfig } from '../slots/repository'
import { formatAppointment, formatDeadline, formatMoney } from './format'
import { buildCalendarEntry } from './ics'
import type { MailMessage } from './mailer'

/** Addresses and links that are the same for every e-mail of this instance. */
export interface MailSettings {
  /** Where notifications about new requests go. */
  operatorEmail: string
  /** Public base URL of this API, for the operator's links (no trailing slash needed). */
  publicApiUrl: string
  /** Page with the request form, linked in refusals; optional. */
  bookingPageUrl?: string | undefined
}

export interface MailContext {
  config: TenantConfig
  request: RequestRecord
  location: LocationConfig
  offer: OfferConfig
  /** Intended studio; `null` if it no longer exists. */
  studio: StudioConfig | null
  /** Note of the last status change (message to the customer when declining). */
  note: string | null
  settings: MailSettings
  /** Link to the page where the operator confirms, declines or marks as paid. */
  manageUrl: string
}

/**
 * All wording of the e-mails, per language. English is the default; German uses the informal
 * address («du», decision of 2026-12-07) and Swiss spelling. To add a language, add an entry
 * here and to `LOCALES`.
 */
interface Texts {
  languageName: string
  labels: {
    offer: string
    date: string
    place: string
    price: string
    reference: string
    name: string
    email: string
    phone: string
    message: string
  }
  minutes: string
  greeting: (name: string | null) => string
  signOff: string
  newRequestHint: (url: string) => string
  received: {
    subject: (reference: string) => string
    intro: string
    answerBy: (deadline: string) => string
    answerSoon: string
    held: string
    notHeld: string
    addressLater: string
  }
  confirmed: {
    subject: (offer: string, when: string) => string
    intro: string
    addressSeparately: string
    calendarEntry: string
    paymentSeparately: string
    paymentViaStudio: string
    cancellation: string
    howToCancel: string
    calendarDescription: (reference: string) => string
  }
  declined: { subject: (reference: string) => string; intro: string }
  expired: { subject: (reference: string) => string; intro: string; apology: string }
  operator: {
    subject: (reference: string, offer: string, location: string, when: string) => string
    intro: string
    customerLanguage: (language: string) => string
    viaAssistant: string
    intendedStudio: (studio: string) => string
    bookStudio: (url: string) => string
    bookFirst: string
    confirm: (url: string) => string
    decline: (url: string) => string
    expires: (deadline: string) => string
    notReserved: string
  }
}

const TEXTS: Record<Locale, Texts> = {
  en: {
    languageName: 'English',
    labels: {
      offer: 'Offer',
      date: 'Date',
      place: 'Location',
      price: 'Price',
      reference: 'Request number',
      name: 'Name',
      email: 'E-mail',
      phone: 'Phone',
      message: 'Message',
    },
    minutes: 'min',
    greeting: (name) => (name ? `Hello ${name}` : 'Hello'),
    signOff: 'Kind regards',
    newRequestHint: (url) => `You can make a new request at any time here: ${url}`,
    received: {
      subject: (reference) => `Your request ${reference} has been received`,
      intro: 'Thank you for your request. I have received it, but it is not confirmed yet.',
      answerBy: (deadline) => `I will get back to you by ${deadline}.`,
      answerSoon: 'I will get back to you as soon as possible.',
      held: 'The time is held for you until then.',
      notHeld:
        'The appointment is only fixed once I confirm it; until then the time may still be given to someone else.',
      addressLater: 'You will receive the exact address with the confirmation.',
    },
    confirmed: {
      subject: (offer, when) => `Confirmed: ${offer} on ${when}`,
      intro: 'Your appointment is confirmed. I look forward to seeing you.',
      addressSeparately: 'I will send you the exact address separately.',
      calendarEntry: 'You will find the appointment attached as a calendar entry (.ics).',
      paymentSeparately: 'You will receive the payment details separately.',
      paymentViaStudio: 'Payment is made directly through the studio.',
      cancellation:
        'Cancellation: free of charge up to 24 hours before the appointment; after that the full amount is due.',
      howToCancel: 'To cancel, please reply to this e-mail.',
      calendarDescription: (reference) => `Request number ${reference}`,
    },
    declined: {
      subject: (reference) => `Your request ${reference}`,
      intro:
        'Thank you for your request. Unfortunately I cannot confirm the requested appointment:',
    },
    expired: {
      subject: (reference) => `Your request ${reference} has expired`,
      intro: 'Unfortunately your request could not be confirmed in time and has expired:',
      apology: 'I apologise for the inconvenience.',
    },
    operator: {
      subject: (reference, offer, location, when) =>
        `New request ${reference}: ${offer}, ${location}, ${when}`,
      intro: 'New request through the form.',
      customerLanguage: (language) => `Language of the request: ${language}.`,
      viaAssistant:
        'Sent by an AI assistant on behalf of the customer (according to the assistant itself).',
      intendedStudio: (studio) => `Intended studio: ${studio}`,
      bookStudio: (url) => `Book the studio: ${url}`,
      bookFirst: 'Please book the studio first, then confirm.',
      confirm: (url) => `Confirm: ${url}`,
      decline: (url) => `Decline: ${url}`,
      expires: (deadline) => `Without an answer the request expires on ${deadline}.`,
      notReserved:
        'The time is not reserved: further requests for the same time are possible until one is confirmed.',
    },
  },
  de: {
    languageName: 'Deutsch',
    labels: {
      offer: 'Angebot',
      date: 'Termin',
      place: 'Ort',
      price: 'Preis',
      reference: 'Anfragenummer',
      name: 'Name',
      email: 'E-Mail',
      phone: 'Telefon',
      message: 'Nachricht',
    },
    minutes: 'Min.',
    greeting: (name) => (name ? `Hallo ${name}` : 'Hallo'),
    signOff: 'Freundliche Grüsse',
    newRequestHint: (url) => `Eine neue Anfrage kannst du jederzeit hier stellen: ${url}`,
    received: {
      subject: (reference) => `Deine Anfrage ${reference} ist eingegangen`,
      intro: 'Vielen Dank für deine Anfrage. Sie ist eingegangen, aber noch nicht bestätigt.',
      answerBy: (deadline) => `Ich melde mich bis ${deadline} bei dir.`,
      answerSoon: 'Ich melde mich so rasch wie möglich bei dir.',
      held: 'Die Zeit ist bis dahin für dich vorgemerkt.',
      notHeld:
        'Der Termin ist erst mit meiner Bestätigung fest; bis dahin kann die Zeit noch anderweitig vergeben werden.',
      addressLater: 'Die genaue Adresse erhältst du mit der Bestätigung.',
    },
    confirmed: {
      subject: (offer, when) => `Bestätigt: ${offer} am ${when}`,
      intro: 'Dein Termin ist bestätigt. Ich freue mich auf dich.',
      addressSeparately: 'Die genaue Adresse teile ich dir separat mit.',
      calendarEntry: 'Den Termin findest du im Anhang als Kalendereintrag (.ics).',
      paymentSeparately: 'Die Zahlungsinformationen erhältst du separat.',
      paymentViaStudio: 'Die Bezahlung erfolgt direkt über das Studio.',
      cancellation:
        'Absage: kostenlos bis 24 Stunden vor dem Termin, danach wird der volle Betrag fällig.',
      howToCancel: 'Für eine Absage antworte bitte auf diese E-Mail.',
      calendarDescription: (reference) => `Anfragenummer ${reference}`,
    },
    declined: {
      subject: (reference) => `Deine Anfrage ${reference}`,
      intro:
        'Vielen Dank für deine Anfrage. Leider kann ich den gewünschten Termin nicht bestätigen:',
    },
    expired: {
      subject: (reference) => `Deine Anfrage ${reference} ist verfallen`,
      intro:
        'Deine Anfrage konnte leider nicht innert der Frist bestätigt werden und ist verfallen:',
      apology: 'Bitte entschuldige die Umstände.',
    },
    operator: {
      subject: (reference, offer, location, when) =>
        `Neue Anfrage ${reference}: ${offer}, ${location}, ${when}`,
      intro: 'Neue Anfrage über das Formular.',
      customerLanguage: (language) => `Sprache der Anfrage: ${language}.`,
      viaAssistant:
        'Gesendet von einem KI-Assistenten im Auftrag des Kunden (laut eigener Angabe des Assistenten).',
      intendedStudio: (studio) => `Vorgesehenes Studio: ${studio}`,
      bookStudio: (url) => `Studio buchen: ${url}`,
      bookFirst: 'Bitte zuerst das Studio buchen, dann bestätigen.',
      confirm: (url) => `Bestätigen: ${url}`,
      decline: (url) => `Ablehnen:   ${url}`,
      expires: (deadline) => `Ohne Antwort verfällt die Anfrage am ${deadline}.`,
      notReserved:
        'Die Zeit ist nicht reserviert: Weitere Anfragen für dieselbe Zeit sind möglich, bis eine bestätigt ist.',
    },
  },
}

function lines(...parts: (string | null | false | undefined)[]): string {
  return parts.filter((part): part is string => typeof part === 'string').join('\n')
}

/** Aligned `Label:  value` rows. */
function table(rows: [label: string, value: string | null][]): string {
  const shown = rows.filter((row): row is [string, string] => row[1] !== null)
  const width = Math.max(...shown.map(([label]) => label.length)) + 2
  return shown.map(([label, value]) => `  ${`${label}:`.padEnd(width)} ${value}`).join('\n')
}

function summary(context: MailContext, locale: Locale, place: string): string {
  const { request, offer, location } = context
  const t = TEXTS[locale]
  return table([
    [
      t.labels.offer,
      `${localized(offer.name, offer.nameI18n, locale)} (${request.durationMinutes} ${t.minutes})`,
    ],
    [t.labels.date, formatAppointment(request.startsAt, request.endsAt, location.timezone, locale)],
    [t.labels.place, place],
    [t.labels.price, formatMoney(request.amountRappen, request.currency)],
    [t.labels.reference, request.reference],
  ])
}

/** Before the confirmation only the approximate location is named, never the address (K8). */
function approximatePlace(context: MailContext, locale: Locale): string {
  const { studio, location } = context
  return studio?.areaDescription
    ? `${location.name} (${localized(studio.areaDescription, studio.areaDescriptionI18n, locale)})`
    : location.name
}

function signOff(context: MailContext, locale: Locale): string {
  return lines('', TEXTS[locale].signOff, context.config.tenantName)
}

function newRequestHint(context: MailContext, locale: Locale): string | null {
  const url = context.settings.bookingPageUrl
  return url ? lines('', TEXTS[locale].newRequestHint(url)) : null
}

/** E-mails to the customer are written in the language they used in the form. */
function toCustomer(
  context: MailContext,
  subject: string,
  text: string,
  attachments?: MailMessage['attachments'],
): MailMessage | null {
  // Without an address (removed by the retention run) there is nobody to write to.
  if (!context.request.customerEmail) return null
  return {
    to: context.request.customerEmail,
    replyTo: context.settings.operatorEmail,
    subject,
    text,
    ...(attachments ? { attachments } : {}),
  }
}

function received(context: MailContext): MailMessage | null {
  const { request, location, config } = context
  const locale = request.locale
  const t = TEXTS[locale]
  return toCustomer(
    context,
    t.received.subject(request.reference),
    lines(
      t.greeting(request.customerName),
      '',
      t.received.intro,
      '',
      summary(context, locale, approximatePlace(context, locale)),
      '',
      request.expiresAt
        ? t.received.answerBy(formatDeadline(request.expiresAt, location.timezone, locale))
        : t.received.answerSoon,
      config.settings.pendingRequestsBlock ? t.received.held : t.received.notHeld,
      t.received.addressLater,
      signOff(context, locale),
    ),
  )
}

/** The notification is written in the operator's language, whatever the customer used. */
function operatorNotice(context: MailContext): MailMessage {
  const { request, location, studio, offer, config } = context
  const locale = config.operatorLocale
  const t = TEXTS[locale]
  const room = studio?.rooms.find((r) => r.id === request.roomId)
  const when = formatAppointment(request.startsAt, request.endsAt, location.timezone, locale)
  return {
    to: context.settings.operatorEmail,
    ...(request.customerEmail ? { replyTo: request.customerEmail } : {}),
    subject: t.operator.subject(
      request.reference,
      localized(offer.name, offer.nameI18n, locale),
      location.name,
      when,
    ),
    text: lines(
      t.operator.intro,
      '',
      summary(context, locale, location.name),
      '',
      table([
        [t.labels.name, request.customerName ?? '–'],
        [t.labels.email, request.customerEmail ?? '–'],
        [t.labels.phone, request.customerPhone ?? '–'],
        [t.labels.message, request.message],
      ]),
      '',
      t.operator.customerLanguage(TEXTS[request.locale].languageName),
      request.submittedBy === 'assistant' ? t.operator.viaAssistant : null,
      '',
      t.operator.intendedStudio(studio ? `${studio.name}${room ? `, ${room.name}` : ''}` : '–'),
      studio?.bookingPortalUrl ? t.operator.bookStudio(studio.bookingPortalUrl) : null,
      '',
      t.operator.bookFirst,
      '',
      t.operator.confirm(`${context.manageUrl}?do=confirm`),
      t.operator.decline(`${context.manageUrl}?do=decline`),
      '',
      request.expiresAt
        ? t.operator.expires(formatDeadline(request.expiresAt, location.timezone, locale))
        : null,
      config.settings.pendingRequestsBlock ? null : t.operator.notReserved,
    ),
  }
}

function confirmed(context: MailContext): MailMessage | null {
  const { request, location, studio, offer, config } = context
  const locale = request.locale
  const t = TEXTS[locale]
  const address = studio?.address ?? null
  const place = studio ? studio.name + (address ? `, ${address}` : '') : location.name
  const offerName = localized(offer.name, offer.nameI18n, locale)
  const entry = buildCalendarEntry({
    uid: `${request.reference}@${new URL(context.settings.publicApiUrl).hostname}`,
    start: request.startsAt,
    end: request.endsAt,
    summary: `${offerName} – ${config.tenantName}`,
    location: studio ? place : null,
    description: t.confirmed.calendarDescription(request.reference),
    createdAt: request.createdAt,
  })
  return toCustomer(
    context,
    t.confirmed.subject(
      offerName,
      formatAppointment(request.startsAt, request.endsAt, location.timezone, locale),
    ),
    lines(
      t.greeting(request.customerName),
      '',
      t.confirmed.intro,
      '',
      summary(context, locale, place),
      address ? null : lines('', t.confirmed.addressSeparately),
      '',
      t.confirmed.calendarEntry,
      request.paymentStatus === 'not_applicable'
        ? t.confirmed.paymentViaStudio
        : t.confirmed.paymentSeparately,
      '',
      t.confirmed.cancellation,
      t.confirmed.howToCancel,
      signOff(context, locale),
    ),
    [{ filename: 'termin.ics', content: entry, contentType: 'text/calendar; charset=utf-8' }],
  )
}

function declined(context: MailContext): MailMessage | null {
  const { request } = context
  const locale = request.locale
  const t = TEXTS[locale]
  return toCustomer(
    context,
    t.declined.subject(request.reference),
    lines(
      t.greeting(request.customerName),
      '',
      t.declined.intro,
      '',
      summary(context, locale, approximatePlace(context, locale)),
      // Written by the operator herself, so it is passed on as it is, in her words.
      context.note ? lines('', context.note) : null,
      newRequestHint(context, locale),
      signOff(context, locale),
    ),
  )
}

function expired(context: MailContext): MailMessage | null {
  const { request } = context
  const locale = request.locale
  const t = TEXTS[locale]
  return toCustomer(
    context,
    t.expired.subject(request.reference),
    lines(
      t.greeting(request.customerName),
      '',
      t.expired.intro,
      '',
      summary(context, locale, approximatePlace(context, locale)),
      '',
      t.expired.apology,
      newRequestHint(context, locale),
      signOff(context, locale),
    ),
  )
}

/** Renders an e-mail; `null` if there is no recipient (any more). */
export function renderMail(kind: MailKind, context: MailContext): MailMessage | null {
  switch (kind) {
    case 'request_received_customer':
      return received(context)
    case 'request_received_operator':
      return operatorNotice(context)
    case 'request_confirmed_customer':
      return confirmed(context)
    case 'request_declined_customer':
      return declined(context)
    case 'request_expired_customer':
      return expired(context)
  }
}
