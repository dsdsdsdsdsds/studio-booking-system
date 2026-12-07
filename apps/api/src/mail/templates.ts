import { localized } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { MailKind, ProposalRecord, RequestRecord } from '../requests/repository'
import type { LocationConfig, OfferConfig, StudioConfig, TenantConfig } from '../slots/repository'
import { formatAppointment, formatDeadline, formatMoney } from './format'
import { buildCalendarEntries, buildCalendarEntry, buildCalendarFeed } from './ics'
import type { CalendarEntry } from './ics'
import type { MailAttachment, MailMessage } from './mailer'
import type { PaymentInstructions } from '../payment/method'
import type { PaymentState } from '../payment/payments'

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
  /** All requests of the series the request belongs to; `null` for a single request. */
  series: RequestRecord[] | null
  /** The customer's link for every request of the series, by request id. */
  seriesUrls: Record<string, string>
  /** The operator's link for every request of the series, by request id. */
  seriesManageUrls: Record<string, string>
  /** Note of the last status change (a message written by the operator or the customer). */
  note: string | null
  /** Status before the last change (tells a cancelled appointment from a withdrawn request). */
  previousStatus: RequestRecord['status'] | null
  /** Alternatives currently proposed to the customer. */
  proposals: { proposal: ProposalRecord; location: LocationConfig; studio: StudioConfig | null }[]
  settings: MailSettings
  /** Link to the page where the operator confirms, declines, cancels or marks as paid. */
  manageUrl: string
  /** Link to the customer's own page: accept an alternative, cancel or withdraw. */
  customerUrl: string
  /** Where the request stands with the payment part (for hints about refunds and amounts due). */
  paymentState: PaymentState
  /** How to pay, for the confirmation; from the payment part right before sending. */
  payment: PaymentInstructions | null
  /** Invoice showing the customer's address, for the e-mail that delivers it. */
  invoice: MailAttachment | null
}

/**
 * All wording of the e-mails, per language. English is the default; German uses the informal
 * address («du», decision of 2026-12-07) and Swiss spelling. To add a language, add an entry
 * here and to `LOCALES`.
 */
interface Texts {
  alerts: {
    calendarSubject: (count: number) => string
    calendarIntro: string
    calendarNoDetail: string
    availableCalendar: (locations: string | null) => string
    blockedCalendar: string
    calendarOutro: (url: string) => string
    mailSubject: (reference: string) => string
    mailIntro: (kind: string) => string
    mailOutro: (url: string) => string
    paymentSubject: (reference: string) => string
    paymentText: (reference: string, url: string) => string
    kinds: Record<MailKind, string>
  }
  /** The operator's appointments as a calendar she subscribes to. */
  feed: {
    name: (tenant: string) => string
    nameRemoved: string
    description: (reference: string, location: string, room: string | null) => string
  }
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
    withdraw: (url: string) => string
  }
  confirmed: {
    subject: (offer: string, when: string) => string
    intro: string
    addressSeparately: string
    calendarEntry: string
    paymentSeparately: string
    cancellation: (hours: number) => string
    howToCancel: (url: string) => string
    calendarDescription: (reference: string) => string
  }
  invoice: { subject: (reference: string) => string; intro: string }
  declined: { subject: (reference: string) => string; intro: string }
  expired: { subject: (reference: string) => string; intro: string; apology: string }
  alternatives: {
    subject: (reference: string) => string
    intro: (when: string) => string
    choose: (deadline: string, url: string) => string
    afterwards: string
  }
  series: {
    subject: (count: number, offer: string) => string
    intro: (count: number) => string
    changeLink: (url: string) => string
    total: string
    calendarEntries: string
    cancellation: (days: number) => string
    alreadyBilled: (reference: string) => string
    makeUp: string
    forfeited: (days: number) => string
    operatorMakeUp: string
    operatorForfeited: (days: number) => string
  }
  cancelled: {
    subject: (offer: string, when: string) => string
    withdrawnSubject: (reference: string) => string
    byCustomer: string
    byOperator: string
    withdrawn: string
    feeDue: (hours: number, amount: string) => string
    noCosts: string
    refund: string
  }
  operator: {
    subject: (reference: string, offer: string, location: string, when: string) => string
    intro: string
    acceptedSubject: (reference: string, offer: string, location: string, when: string) => string
    acceptedIntro: string
    expiringSubject: (reference: string, deadline: string) => string
    expiringIntro: string
    cancelledSubject: (reference: string, offer: string, location: string, when: string) => string
    cancelledIntro: string
    withdrawnIntro: string
    cancelStudio: string
    cancelledLate: (amount: string) => string
    cancelledInTime: string
    refundDue: (amount: string) => string
    customerMessage: string
    details: (url: string) => string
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
    alerts: {
      calendarSubject: (count) =>
        count === 1 ? 'A calendar cannot be read' : `${count} calendars cannot be read`,
      calendarIntro:
        'These calendars cannot be read at the moment (no successful read within the last hour). Until they can, the room counts as occupied (or your availability as unknown), so customers see fewer or no free times:',
      calendarNoDetail: 'no details',
      availableCalendar: (locations) => `«Available» calendar (${locations ?? 'all locations'})`,
      blockedCalendar: '«Blocked» calendar',
      calendarOutro: (url) => `Check them and use «Read now» here: ${url}`,
      mailSubject: (reference) => `E-mail could not be delivered: request ${reference}`,
      mailIntro: (kind) =>
        `An e-mail could not be sent despite several attempts and is not tried again: ${kind}.`,
      mailOutro: (url) => `The request: ${url}`,
      paymentSubject: (reference) => `Payment details missing: request ${reference}`,
      paymentText: (reference, url) =>
        `An e-mail for request ${reference} went out without the payment details (or could not be sent at all), because they could not be created. In a confirmation the customer was told that the payment details follow separately. Please check the payment settings: ${url}`,
      kinds: {
        request_received_customer: 'acknowledgement to the customer',
        request_received_operator: 'notification of a new request to you',
        request_confirmed_customer: 'confirmation to the customer',
        request_declined_customer: 'refusal to the customer',
        request_expired_customer: 'notice «expired» to the customer',
        alternative_proposed_customer: 'proposal of other times to the customer',
        alternative_accepted_operator: 'notification «proposal accepted» to you',
        request_cancelled_customer: 'cancellation notice to the customer',
        request_cancelled_operator: 'cancellation notice to you',
        invoice_customer: 'invoice with address to the customer',
        request_expiring_operator: 'reminder before expiry to you',
        series_confirmed_customer: 'confirmation of a series to the customer',
      },
    },
    feed: {
      name: (tenant) => `Appointments ${tenant}`,
      nameRemoved: 'Name removed',
      description: (reference, location, room) =>
        `Request ${reference}, ${location}${room ? `, room: ${room}` : ''}`,
    },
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
      withdraw: (url) =>
        `If you no longer need the appointment, you can withdraw the request here: ${url}`,
    },
    confirmed: {
      subject: (offer, when) => `Confirmed: ${offer} on ${when}`,
      intro: 'Your appointment is confirmed. I look forward to seeing you.',
      addressSeparately: 'I will send you the exact address separately.',
      calendarEntry: 'You will find the appointment attached as a calendar entry (.ics).',
      paymentSeparately: 'You will receive the payment details separately.',
      cancellation: (hours) =>
        `Cancellation: free of charge up to ${hours} hours before the appointment; after that the full amount is due.`,
      howToCancel: (url) => `To cancel, use this link: ${url}`,
      calendarDescription: (reference) => `Request number ${reference}`,
    },
    series: {
      subject: (count, offer) => `Confirmed: ${count} appointments ${offer}`,
      intro: (count) => `Your ${count} appointments are confirmed. I look forward to seeing you.`,
      changeLink: (url) => `Cancel or have it moved: ${url}`,
      total: 'Total',
      calendarEntries: 'You will find the appointments attached as calendar entries (.ics).',
      cancellation: (days) =>
        `Cancellation: the series is binding and is not refunded. If you cancel an appointment at least ${days} days before it, we will find another time for it; after that it is forfeited.`,
      alreadyBilled: (reference) =>
        `This appointment belongs to your series ${reference} and is covered by its invoice.`,
      makeUp:
        'The appointment is not lost: we will find another time for it. I will get in touch with you.',
      forfeited: (days) =>
        `As the cancellation came less than ${days} days before the appointment, it is forfeited and cannot be made up for.`,
      operatorMakeUp:
        'Cancelled in time: the appointment is to be made up for. Book the new time from the page of the request.',
      operatorForfeited: (days) =>
        `Cancelled less than ${days} days before: the appointment is forfeited.`,
    },
    invoice: {
      subject: (reference) => `Your invoice for request ${reference}`,
      intro: 'As requested, you will find the invoice with your address attached (PDF).',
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
    alternatives: {
      subject: (reference) => `Your request ${reference}: alternative times`,
      intro: (when) =>
        `Unfortunately the time you requested (${when}) is not possible. Instead I can offer you:`,
      choose: (deadline, url) => `Please choose one here by ${deadline}: ${url}`,
      afterwards:
        'After that the proposals expire. I will then confirm your choice as soon as the room is booked.',
    },
    cancelled: {
      subject: (offer, when) => `Cancelled: ${offer} on ${when}`,
      withdrawnSubject: (reference) => `Your request ${reference} has been withdrawn`,
      byCustomer: 'Your appointment has been cancelled:',
      byOperator: 'Unfortunately I have to cancel your appointment:',
      withdrawn: 'Your request has been withdrawn:',
      feeDue: (hours, amount) =>
        `As the cancellation came less than ${hours} hours before the appointment, the full amount of ${amount} remains due.`,
      noCosts: 'There are no costs for you.',
      refund: 'The amount you have already paid will be refunded.',
    },
    operator: {
      subject: (reference, offer, location, when) =>
        `New request ${reference}: ${offer}, ${location}, ${when}`,
      intro: 'New request through the form.',
      acceptedSubject: (reference, offer, location, when) =>
        `Proposal accepted ${reference}: ${offer}, ${location}, ${when}`,
      acceptedIntro:
        'The customer accepted one of your proposals. The request is open again for this time.',
      expiringSubject: (reference, deadline) =>
        `Reminder: request ${reference} expires on ${deadline}`,
      expiringIntro: 'This request is still open and expires soon.',
      cancelledSubject: (reference, offer, location, when) =>
        `Cancellation ${reference}: ${offer}, ${location}, ${when}`,
      cancelledIntro: 'The customer cancelled the confirmed appointment:',
      withdrawnIntro: 'The customer withdrew the request:',
      cancelStudio: 'Please cancel the studio booking yourself.',
      cancelledLate: (amount) => `Cancelled too late: the full amount of ${amount} remains due.`,
      cancelledInTime: 'Cancelled in time: nothing is due.',
      refundDue: (amount) => `The customer has already paid: please refund ${amount}.`,
      customerMessage: 'Message from the customer',
      details: (url) => `Details: ${url}`,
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
    alerts: {
      calendarSubject: (count) =>
        count === 1 ? 'Ein Kalender ist nicht lesbar' : `${count} Kalender sind nicht lesbar`,
      calendarIntro:
        'Diese Kalender können zurzeit nicht gelesen werden (kein erfolgreicher Abruf in der letzten Stunde). Solange gilt der Raum als belegt (bzw. deine Verfügbarkeit als unbekannt), Kunden sehen also weniger oder keine freien Zeiten:',
      calendarNoDetail: 'keine Angabe',
      availableCalendar: (locations) => `«Verfügbar»-Kalender (${locations ?? 'alle Standorte'})`,
      blockedCalendar: '«Blockiert»-Kalender',
      calendarOutro: (url) => `Prüfen und «Jetzt lesen» kannst du hier: ${url}`,
      mailSubject: (reference) => `E-Mail nicht zustellbar: Anfrage ${reference}`,
      mailIntro: (kind) =>
        `Eine E-Mail konnte trotz mehrerer Versuche nicht verschickt werden und wird nicht mehr versucht: ${kind}.`,
      mailOutro: (url) => `Die Anfrage: ${url}`,
      paymentSubject: (reference) => `Zahlungsinformationen fehlen: Anfrage ${reference}`,
      paymentText: (reference, url) =>
        `Eine E-Mail zur Anfrage ${reference} ging ohne Zahlungsinformationen hinaus (oder konnte gar nicht verschickt werden), weil diese nicht erzeugt werden konnten. In einer Zusage steht dem Kunden, dass die Zahlungsinformationen separat folgen. Bitte prüfe die Einstellungen zur Bezahlung: ${url}`,
      kinds: {
        request_received_customer: 'Eingangsbestätigung an den Kunden',
        request_received_operator: 'Benachrichtigung über eine neue Anfrage an dich',
        request_confirmed_customer: 'Zusage an den Kunden',
        request_declined_customer: 'Absage an den Kunden',
        request_expired_customer: 'Mitteilung «verfallen» an den Kunden',
        alternative_proposed_customer: 'Terminvorschläge an den Kunden',
        alternative_accepted_operator: 'Benachrichtigung «Vorschlag angenommen» an dich',
        request_cancelled_customer: 'Stornobestätigung an den Kunden',
        request_cancelled_operator: 'Stornomeldung an dich',
        invoice_customer: 'Rechnung mit Adresse an den Kunden',
        request_expiring_operator: 'Erinnerung vor Ablauf an dich',
        series_confirmed_customer: 'Zusage einer Serie an den Kunden',
      },
    },
    feed: {
      name: (tenant) => `Termine ${tenant}`,
      nameRemoved: 'Name entfernt',
      description: (reference, location, room) =>
        `Anfrage ${reference}, ${location}${room ? `, Raum: ${room}` : ''}`,
    },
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
      withdraw: (url) =>
        `Brauchst du den Termin nicht mehr, kannst du die Anfrage hier zurückziehen: ${url}`,
    },
    confirmed: {
      subject: (offer, when) => `Bestätigt: ${offer} am ${when}`,
      intro: 'Dein Termin ist bestätigt. Ich freue mich auf dich.',
      addressSeparately: 'Die genaue Adresse teile ich dir separat mit.',
      calendarEntry: 'Den Termin findest du im Anhang als Kalendereintrag (.ics).',
      paymentSeparately: 'Die Zahlungsinformationen erhältst du separat.',
      cancellation: (hours) =>
        `Absage: kostenlos bis ${hours} Stunden vor dem Termin, danach wird der volle Betrag fällig.`,
      howToCancel: (url) => `Absagen kannst du über diesen Link: ${url}`,
      calendarDescription: (reference) => `Anfragenummer ${reference}`,
    },
    series: {
      subject: (count, offer) => `Zusage: ${count} Termine ${offer}`,
      intro: (count) => `Deine ${count} Termine sind bestätigt. Ich freue mich auf dich.`,
      changeLink: (url) => `Absagen oder verschieben lassen: ${url}`,
      total: 'Total',
      calendarEntries: 'Die Termine findest du im Anhang als Kalendereinträge (.ics).',
      cancellation: (days) =>
        `Absage: Die Serie ist verbindlich und wird nicht zurückerstattet. Sagst du einen Termin mindestens ${days} Tage vorher ab, holen wir ihn zu einer anderen Zeit nach; danach verfällt er.`,
      alreadyBilled: (reference) =>
        `Dieser Termin gehört zu deiner Serie ${reference} und ist mit deren Rechnung abgegolten.`,
      makeUp:
        'Der Termin geht nicht verloren: Wir holen ihn zu einer anderen Zeit nach. Ich melde mich bei dir.',
      forfeited: (days) =>
        `Da die Absage weniger als ${days} Tage vor dem Termin kam, verfällt er und kann nicht nachgeholt werden.`,
      operatorMakeUp:
        'Rechtzeitig abgesagt: Der Termin ist nachzuholen. Buche die neue Zeit über die Seite der Anfrage.',
      operatorForfeited: (days) => `Weniger als ${days} Tage vorher abgesagt: Der Termin verfällt.`,
    },
    invoice: {
      subject: (reference) => `Deine Rechnung zur Anfrage ${reference}`,
      intro: 'Wie gewünscht findest du die Rechnung mit deiner Adresse im Anhang (PDF).',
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
    alternatives: {
      subject: (reference) => `Deine Anfrage ${reference}: Terminvorschläge`,
      intro: (when) =>
        `Leider ist die gewünschte Zeit (${when}) nicht möglich. Stattdessen kann ich dir anbieten:`,
      choose: (deadline, url) => `Bitte wähle bis ${deadline} hier eine Zeit aus: ${url}`,
      afterwards:
        'Danach verfallen die Vorschläge. Deine Wahl bestätige ich dir, sobald der Raum gebucht ist.',
    },
    cancelled: {
      subject: (offer, when) => `Storniert: ${offer} am ${when}`,
      withdrawnSubject: (reference) => `Deine Anfrage ${reference} ist zurückgezogen`,
      byCustomer: 'Dein Termin ist storniert:',
      byOperator: 'Leider muss ich deinen Termin absagen:',
      withdrawn: 'Deine Anfrage ist zurückgezogen:',
      feeDue: (hours, amount) =>
        `Da die Absage weniger als ${hours} Stunden vor dem Termin kam, bleibt der volle Betrag von ${amount} geschuldet.`,
      noCosts: 'Es entstehen dir keine Kosten.',
      refund: 'Den bereits bezahlten Betrag erstatte ich dir zurück.',
    },
    operator: {
      subject: (reference, offer, location, when) =>
        `Neue Anfrage ${reference}: ${offer}, ${location}, ${when}`,
      intro: 'Neue Anfrage über das Formular.',
      acceptedSubject: (reference, offer, location, when) =>
        `Vorschlag angenommen ${reference}: ${offer}, ${location}, ${when}`,
      acceptedIntro:
        'Der Kunde hat einen deiner Vorschläge angenommen. Die Anfrage ist für diese Zeit wieder offen.',
      expiringSubject: (reference, deadline) =>
        `Erinnerung: Anfrage ${reference} verfällt am ${deadline}`,
      expiringIntro: 'Diese Anfrage ist noch offen und verfällt bald.',
      cancelledSubject: (reference, offer, location, when) =>
        `Storno ${reference}: ${offer}, ${location}, ${when}`,
      cancelledIntro: 'Der Kunde hat den bestätigten Termin storniert:',
      withdrawnIntro: 'Der Kunde hat die Anfrage zurückgezogen:',
      cancelStudio: 'Bitte storniere die Studiobuchung selbst.',
      cancelledLate: (amount) =>
        `Zu spät storniert: Der volle Betrag von ${amount} bleibt geschuldet.`,
      cancelledInTime: 'Rechtzeitig storniert: Es ist nichts geschuldet.',
      refundDue: (amount) => `Der Kunde hat bereits bezahlt: bitte ${amount} zurückerstatten.`,
      customerMessage: 'Nachricht des Kunden',
      details: (url) => `Details: ${url}`,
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
      '',
      t.received.withdraw(context.customerUrl),
      signOff(context, locale),
    ),
  )
}

/** The notification is written in the operator's language, whatever the customer used. */
function operatorNotice(
  context: MailContext,
  occasion: 'new' | 'accepted' | 'expiring' = 'new',
): MailMessage | null {
  const { request, location, studio, offer, config } = context
  const locale = config.operatorLocale
  const t = TEXTS[locale]
  const room = studio?.rooms.find((r) => r.id === request.roomId)
  const when = formatAppointment(request.startsAt, request.endsAt, location.timezone, locale)
  // A reminder is pointless once the request has been answered or has no deadline any more.
  if (occasion === 'expiring' && (request.status !== 'requested' || request.expiresAt === null)) {
    return null
  }
  return {
    to: context.settings.operatorEmail,
    ...(request.customerEmail ? { replyTo: request.customerEmail } : {}),
    subject:
      occasion === 'expiring' && request.expiresAt !== null
        ? t.operator.expiringSubject(
            request.reference,
            formatDeadline(request.expiresAt, location.timezone, locale),
          )
        : (occasion === 'accepted' ? t.operator.acceptedSubject : t.operator.subject)(
            request.reference,
            localized(offer.name, offer.nameI18n, locale),
            location.name,
            when,
          ),
    text: lines(
      occasion === 'expiring'
        ? t.operator.expiringIntro
        : occasion === 'accepted'
          ? t.operator.acceptedIntro
          : t.operator.intro,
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

/** The first request of the series the request belongs to; `null` for a single request. */
function seriesLead(context: MailContext): RequestRecord | null {
  const { request, series } = context
  if (request.seriesId === null) return null
  return series?.find((r) => r.id === request.seriesId) ?? request
}

/** One confirmation for all appointments a series was booked with, with one invoice. */
function seriesConfirmed(context: MailContext): MailMessage | null {
  const { request, offer, config } = context
  const locale = request.locale
  const t = TEXTS[locale]
  const offerName = localized(offer.name, offer.nameI18n, locale)
  const members = (context.series ?? [request]).filter(
    (r) => !r.seriesReplacement && r.status === 'confirmed',
  )
  const host = new URL(context.settings.publicApiUrl).hostname
  const placed = members.map((member) => {
    const location = config.locations.find((l) => l.id === member.locationId)
    const studio = location?.studios.find((s) => s.id === member.studioId)
    return {
      member,
      timezone: location?.timezone ?? config.timezone,
      place: studio
        ? studio.name + (studio.address ? `, ${studio.address}` : '')
        : (location?.name ?? ''),
      hasAddress: Boolean(studio?.address),
    }
  })
  const entries = placed.map(({ member, place, hasAddress }): CalendarEntry => ({
    uid: `${member.reference}@${host}`,
    start: member.startsAt,
    end: member.endsAt,
    summary: `${offerName} – ${config.tenantName}`,
    location: hasAddress ? place : null,
    description: t.confirmed.calendarDescription(member.reference),
    createdAt: member.createdAt,
  }))
  const total = members.reduce((sum, member) => sum + member.amountRappen, 0)
  return toCustomer(
    context,
    t.series.subject(members.length, offerName),
    lines(
      t.greeting(request.customerName),
      '',
      t.series.intro(members.length),
      '',
      ...placed.flatMap(({ member, timezone, place }) => [
        `- ${formatAppointment(member.startsAt, member.endsAt, timezone, locale)}, ${place}`,
        `  ${t.series.changeLink(context.seriesUrls[member.id] ?? context.customerUrl)}`,
      ]),
      '',
      table([
        [t.labels.offer, `${offerName} (${request.durationMinutes} ${t.minutes})`],
        [t.series.total, formatMoney(total, request.currency)],
        [t.labels.reference, request.reference],
      ]),
      placed.every((p) => p.hasAddress) ? null : lines('', t.confirmed.addressSeparately),
      '',
      t.series.calendarEntries,
      context.payment?.text ?? t.confirmed.paymentSeparately,
      '',
      t.series.cancellation(config.seriesCancellationDays),
      signOff(context, locale),
    ),
    [
      {
        filename: 'termine.ics',
        content: buildCalendarEntries(entries),
        contentType: 'text/calendar; charset=utf-8',
      },
      ...(context.payment?.attachments ?? []),
    ],
  )
}

function confirmed(context: MailContext): MailMessage | null {
  const { request, location, studio, offer, config } = context
  const locale = request.locale
  const t = TEXTS[locale]
  const address = studio?.address ?? null
  const place = studio ? studio.name + (address ? `, ${address}` : '') : location.name
  const offerName = localized(offer.name, offer.nameI18n, locale)
  // An appointment booked into a series later: billed with the series, cancelled by its rules.
  const lead = seriesLead(context)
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
      lead
        ? t.series.alreadyBilled(lead.reference)
        : (context.payment?.text ?? t.confirmed.paymentSeparately),
      '',
      lead
        ? t.series.cancellation(config.seriesCancellationDays)
        : t.confirmed.cancellation(config.freeCancellationHours),
      t.confirmed.howToCancel(context.customerUrl),
      signOff(context, locale),
    ),
    [
      { filename: 'termin.ics', content: entry, contentType: 'text/calendar; charset=utf-8' },
      ...(context.payment?.attachments ?? []),
    ],
  )
}

/** The invoice again, now with the address the customer entered on their page. */
function invoice(context: MailContext): MailMessage | null {
  const { request } = context
  // Without the attachment there is nothing to send.
  if (!context.invoice) return null
  const locale = request.locale
  const t = TEXTS[locale]
  return toCustomer(
    context,
    t.invoice.subject(request.reference),
    lines(t.greeting(request.customerName), '', t.invoice.intro, signOff(context, locale)),
    [context.invoice],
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

function place(location: LocationConfig, studio: StudioConfig | null, locale: Locale): string {
  return studio?.areaDescription
    ? `${location.name} (${localized(studio.areaDescription, studio.areaDescriptionI18n, locale)})`
    : location.name
}

function alternativesProposed(context: MailContext): MailMessage | null {
  const { request, location } = context
  const locale = request.locale
  const t = TEXTS[locale]
  if (context.proposals.length === 0) return null
  return toCustomer(
    context,
    t.alternatives.subject(request.reference),
    lines(
      t.greeting(request.customerName),
      '',
      t.alternatives.intro(
        formatAppointment(request.startsAt, request.endsAt, location.timezone, locale),
      ),
      '',
      ...context.proposals.map(
        ({ proposal, location: at, studio }) =>
          `  - ${formatAppointment(proposal.startsAt, proposal.endsAt, at.timezone, locale)}, ${place(at, studio, locale)}`,
      ),
      // Written by the operator herself, passed on in her words.
      context.note ? lines('', context.note) : null,
      '',
      request.expiresAt
        ? t.alternatives.choose(
            formatDeadline(request.expiresAt, location.timezone, locale),
            context.customerUrl,
          )
        : context.customerUrl,
      t.alternatives.afterwards,
      signOff(context, locale),
    ),
  )
}

/** A confirmed appointment was cancelled – or a request withdrawn before it was confirmed. */
function wasAppointment(context: MailContext): boolean {
  return context.previousStatus === 'confirmed'
}

function cancelledForCustomer(context: MailContext): MailMessage | null {
  const { request, location, offer, config } = context
  const locale = request.locale
  const t = TEXTS[locale]
  const appointment = wasAppointment(context)
  const byOperator = request.cancelledBy === 'operator'
  const amount = formatMoney(request.amountRappen, request.currency)
  return toCustomer(
    context,
    appointment
      ? t.cancelled.subject(
          localized(offer.name, offer.nameI18n, locale),
          formatAppointment(request.startsAt, request.endsAt, location.timezone, locale),
        )
      : t.cancelled.withdrawnSubject(request.reference),
    lines(
      t.greeting(request.customerName),
      '',
      !appointment
        ? t.cancelled.withdrawn
        : byOperator
          ? t.cancelled.byOperator
          : t.cancelled.byCustomer,
      '',
      summary(context, locale, approximatePlace(context, locale)),
      // The operator's own words (e.g. the offer of another date).
      byOperator && context.note ? lines('', context.note) : null,
      appointment ? '' : null,
      !appointment
        ? null
        : request.seriesId !== null
          ? request.cancellationFee
            ? t.series.forfeited(config.seriesCancellationDays)
            : t.series.makeUp
          : request.cancellationFee
            ? t.cancelled.feeDue(config.freeCancellationHours, amount)
            : context.paymentState === 'paid'
              ? t.cancelled.refund
              : t.cancelled.noCosts,
      newRequestHint(context, locale),
      signOff(context, locale),
    ),
  )
}

/** Tells the operator that the customer cancelled or withdrew. */
function cancelledForOperator(context: MailContext): MailMessage {
  const { request, location, offer, config } = context
  const locale = config.operatorLocale
  const t = TEXTS[locale]
  const appointment = wasAppointment(context)
  const amount = formatMoney(request.amountRappen, request.currency)
  return {
    to: context.settings.operatorEmail,
    ...(request.customerEmail ? { replyTo: request.customerEmail } : {}),
    subject: t.operator.cancelledSubject(
      request.reference,
      localized(offer.name, offer.nameI18n, locale),
      location.name,
      formatAppointment(request.startsAt, request.endsAt, location.timezone, locale),
    ),
    text: lines(
      appointment ? t.operator.cancelledIntro : t.operator.withdrawnIntro,
      '',
      summary(context, locale, location.name),
      '',
      table([
        [t.labels.name, request.customerName ?? '–'],
        [t.operator.customerMessage, context.note],
      ]),
      appointment ? '' : null,
      appointment ? t.operator.cancelStudio : null,
      !appointment
        ? null
        : request.seriesId !== null
          ? request.cancellationFee
            ? t.series.operatorForfeited(config.seriesCancellationDays)
            : t.series.operatorMakeUp
          : request.cancellationFee
            ? t.operator.cancelledLate(amount)
            : t.operator.cancelledInTime,
      appointment &&
        request.seriesId === null &&
        !request.cancellationFee &&
        context.paymentState === 'paid'
        ? t.operator.refundDue(amount)
        : null,
      '',
      t.operator.details(context.manageUrl),
    ),
  }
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
    case 'series_confirmed_customer':
      return seriesConfirmed(context)
    case 'request_declined_customer':
      return declined(context)
    case 'request_expired_customer':
      return expired(context)
    case 'alternative_proposed_customer':
      return alternativesProposed(context)
    case 'alternative_accepted_operator':
      return operatorNotice(context, 'accepted')
    case 'request_cancelled_customer':
      return cancelledForCustomer(context)
    case 'request_cancelled_operator':
      return cancelledForOperator(context)
    case 'invoice_customer':
      return invoice(context)
    case 'request_expiring_operator':
      return operatorNotice(context, 'expiring')
  }
}

const adminUrl = (settings: MailSettings, page: string) =>
  `${settings.publicApiUrl.replace(/\/+$/, '')}/admin/${page}`

/** A calendar as named in an alert: a room, or one of the trainer's own calendars. */
export type AlertCalendar =
  | { kind: 'room'; name: string }
  | { kind: 'available'; locations: string | null }
  | { kind: 'blocked' }

/** Tells the operator which calendars cannot be read. Never contains a link or ID of a calendar. */
export function calendarAlert(
  locale: Locale,
  settings: MailSettings,
  calendars: { calendar: AlertCalendar; error: string | null }[],
): MailMessage {
  const t = TEXTS[locale].alerts
  const name = (calendar: AlertCalendar) =>
    calendar.kind === 'room'
      ? calendar.name
      : calendar.kind === 'available'
        ? t.availableCalendar(calendar.locations)
        : t.blockedCalendar
  return {
    to: settings.operatorEmail,
    subject: t.calendarSubject(calendars.length),
    text: lines(
      t.calendarIntro,
      '',
      ...calendars.map((c) => `- ${name(c.calendar)} (${c.error ?? t.calendarNoDetail})`),
      '',
      t.calendarOutro(adminUrl(settings, 'calendars')),
    ),
  }
}

/** Tells the operator that an e-mail was given up; no personal data, only the request number. */
export function deliveryAlert(
  locale: Locale,
  settings: MailSettings,
  failed: { reference: string; kind: MailKind; manageUrl: string },
): MailMessage {
  const t = TEXTS[locale].alerts
  return {
    to: settings.operatorEmail,
    subject: t.mailSubject(failed.reference),
    text: lines(t.mailIntro(t.kinds[failed.kind]), '', t.mailOutro(failed.manageUrl)),
  }
}

/** Tells the operator that payment details could not be produced for an e-mail. */
export function paymentAlert(
  locale: Locale,
  settings: MailSettings,
  reference: string,
): MailMessage {
  const t = TEXTS[locale].alerts
  return {
    to: settings.operatorEmail,
    subject: t.paymentSubject(reference),
    text: t.paymentText(reference, adminUrl(settings, 'settings')),
  }
}

/**
 * The confirmed appointments as a calendar (.ics) the operator subscribes to. It carries what
 * she needs at a glance – who, what, where – but no contact data; everything else is on the
 * page of the request. Entries use the same UID as the customer's calendar entry.
 */
export function appointmentsFeed(
  locale: Locale,
  settings: MailSettings,
  config: TenantConfig,
  appointments: RequestRecord[],
): string {
  const t = TEXTS[locale].feed
  const host = new URL(settings.publicApiUrl).hostname
  return buildCalendarFeed(
    t.name(config.tenantName),
    appointments.map((request) => {
      const location = config.locations.find((l) => l.id === request.locationId)
      const studio = location?.studios.find((s) => s.id === request.studioId)
      const room = studio?.rooms.find((r) => r.id === request.roomId)
      const offer = config.offers.find((o) => o.id === request.offerId)
      const what = offer ? localized(offer.name, offer.nameI18n, locale) : request.reference
      return {
        uid: `${request.reference}@${host}`,
        start: request.startsAt,
        end: request.endsAt,
        summary: `${request.customerName ?? t.nameRemoved} – ${what}`,
        location: studio ? studio.name + (studio.address ? `, ${studio.address}` : '') : null,
        description: t.description(request.reference, location?.name ?? '–', room?.name ?? null),
        createdAt: request.createdAt,
      }
    }),
  )
}
