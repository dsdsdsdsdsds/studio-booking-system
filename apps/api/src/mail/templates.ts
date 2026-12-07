import { localized } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import type { MailKind, ProposalRecord, RequestRecord } from '../requests/repository'
import type { LocationConfig, OfferConfig, StudioConfig, TenantConfig } from '../slots/repository'
import { formatAppointment, formatDate, formatDeadline, formatMoney } from './format'
import { buildCalendarEntry } from './ics'
import type { MailAttachment, MailMessage } from './mailer'
import { formatVatRate, includedVat, qrBillData } from '../payment/qr-bill'
import type { QrBillDocument } from '../payment/qr-bill'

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
  /** QR-bill for the confirmation, created right before sending; `null` = none. */
  bill: MailAttachment | null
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
    billSubject: (reference: string) => string
    billText: (reference: string, url: string) => string
    kinds: Record<MailKind, string>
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
    paymentBill: (amount: string) => string
    paymentViaStudio: string
    cancellation: (hours: number) => string
    howToCancel: (url: string) => string
    calendarDescription: (reference: string) => string
  }
  bill: {
    title: string
    filename: (reference: string) => string
    invoiceDate: string
    billedTo: string
    terms: string
    dueNow: string
    paid: string
    mailSubject: (reference: string) => string
    mailIntro: string
    priceWithVat: (amount: string, rate: string, vat: string) => string
  }
  declined: { subject: (reference: string) => string; intro: string }
  expired: { subject: (reference: string) => string; intro: string; apology: string }
  alternatives: {
    subject: (reference: string) => string
    intro: (when: string) => string
    choose: (deadline: string, url: string) => string
    afterwards: string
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
      billSubject: (reference) => `QR-bill missing: request ${reference}`,
      billText: (reference, url) =>
        `The confirmation for request ${reference} went out without the QR-bill, because the bill could not be created. The customer was told that the payment details follow separately. Please check the account details: ${url}`,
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
      },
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
      paymentBill: (amount) =>
        `Payment: the QR-bill for ${amount} is attached (PDF) and due immediately. You can scan it with your banking app.`,
      paymentViaStudio: 'Payment is made directly through the studio.',
      cancellation: (hours) =>
        `Cancellation: free of charge up to ${hours} hours before the appointment; after that the full amount is due.`,
      howToCancel: (url) => `To cancel, use this link: ${url}`,
      calendarDescription: (reference) => `Request number ${reference}`,
    },
    bill: {
      title: 'Invoice',
      filename: (reference) => `qr-bill-${reference}.pdf`,
      invoiceDate: 'Invoice date',
      billedTo: 'Billed to',
      terms: 'Payment',
      dueNow: 'Due immediately',
      paid: 'Paid',
      mailSubject: (reference) => `Your invoice for request ${reference}`,
      mailIntro: 'As requested, you will find the invoice with your address attached (PDF).',
      priceWithVat: (amount, rate, vat) => `${amount} incl. ${rate} % VAT (${vat})`,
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
      billSubject: (reference) => `QR-Rechnung fehlt: Anfrage ${reference}`,
      billText: (reference, url) =>
        `Die Zusage zur Anfrage ${reference} ging ohne QR-Rechnung hinaus, weil die Rechnung nicht erzeugt werden konnte. Dem Kunden steht, dass die Zahlungsinformationen separat folgen. Bitte prüfe die Kontoangaben: ${url}`,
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
      },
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
      paymentBill: (amount) =>
        `Bezahlung: Die QR-Rechnung über ${amount} findest du im Anhang (PDF), sie ist sofort fällig. Du kannst sie mit deiner E-Banking-App scannen.`,
      paymentViaStudio: 'Die Bezahlung erfolgt direkt über das Studio.',
      cancellation: (hours) =>
        `Absage: kostenlos bis ${hours} Stunden vor dem Termin, danach wird der volle Betrag fällig.`,
      howToCancel: (url) => `Absagen kannst du über diesen Link: ${url}`,
      calendarDescription: (reference) => `Anfragenummer ${reference}`,
    },
    bill: {
      title: 'Rechnung',
      filename: (reference) => `qr-rechnung-${reference}.pdf`,
      invoiceDate: 'Rechnungsdatum',
      billedTo: 'Rechnung an',
      terms: 'Zahlung',
      dueNow: 'Sofort fällig',
      paid: 'Bezahlt',
      mailSubject: (reference) => `Deine Rechnung zur Anfrage ${reference}`,
      mailIntro: 'Wie gewünscht findest du die Rechnung mit deiner Adresse im Anhang (PDF).',
      priceWithVat: (amount, rate, vat) => `${amount} inkl. ${rate} % MWST (${vat})`,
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
        : context.bill
          ? t.confirmed.paymentBill(formatMoney(request.amountRappen, request.currency))
          : t.confirmed.paymentSeparately,
      '',
      t.confirmed.cancellation(config.freeCancellationHours),
      t.confirmed.howToCancel(context.customerUrl),
      signOff(context, locale),
    ),
    [
      { filename: 'termin.ics', content: entry, contentType: 'text/calendar; charset=utf-8' },
      ...(context.bill ? [context.bill] : []),
    ],
  )
}

/**
 * The invoice with QR-bill for the customer, in their language – or `null` if the studio
 * charges, the payee is not set up or its account is not usable. Once paid, it comes without
 * the payment part.
 */
export function confirmationBill(
  context: MailContext,
  now: number,
): { filename: string; document: QrBillDocument } | null {
  const { request, config, offer, location } = context
  if (request.paymentStatus === 'not_applicable' || !config.payee) return null
  const billing = request.billingAddress
  const data = qrBillData(
    config.payee,
    request,
    billing && request.customerName
      ? {
          name: request.customerName.slice(0, 70),
          address: billing.street,
          zip: billing.postalCode,
          city: billing.city,
          country: billing.country,
        }
      : undefined,
  )
  if (!data) return null
  const locale = request.locale
  const t = TEXTS[locale]
  const { payee } = config
  const price = formatMoney(request.amountRappen, request.currency)
  const billedAddress = billing
    ? [
        billing.street,
        (billing.country === 'CH' ? '' : billing.country + '-') +
          billing.postalCode +
          ' ' +
          billing.city,
      ]
    : []
  return {
    filename: t.bill.filename(request.reference),
    document: {
      data,
      language: locale === 'de' ? 'DE' : 'EN',
      title: t.bill.title,
      sender: [
        payee.name,
        [payee.street, payee.buildingNumber].filter(Boolean).join(' '),
        `${payee.postalCode} ${payee.city}`,
        payee.vat?.number ?? '',
      ].filter((line) => line.length > 0),
      rows: [
        [
          t.labels.offer,
          `${localized(offer.name, offer.nameI18n, locale)} (${request.durationMinutes} ${t.minutes})`,
        ],
        [
          t.labels.date,
          formatAppointment(request.startsAt, request.endsAt, location.timezone, locale),
        ],
        [
          t.labels.price,
          payee.vat
            ? t.bill.priceWithVat(
                price,
                formatVatRate(payee.vat.rateBasisPoints),
                formatMoney(
                  includedVat(request.amountRappen, payee.vat.rateBasisPoints),
                  request.currency,
                ),
              )
            : price,
        ],
        [t.labels.reference, request.reference],
        [t.bill.invoiceDate, formatDate(now, location.timezone, locale)],
        ...(request.customerName
          ? [
              [t.bill.billedTo, [request.customerName, ...billedAddress].join(', ')] as [
                string,
                string,
              ],
            ]
          : []),
        [t.bill.terms, request.paymentStatus === 'paid' ? t.bill.paid : t.bill.dueNow],
      ],
      paymentPart: request.paymentStatus === 'open',
      createdAt: new Date(now),
    },
  }
}

/** The invoice again, now with the address the customer entered on their page. */
function invoice(context: MailContext): MailMessage | null {
  const { request } = context
  // Without the attachment there is nothing to send.
  if (!context.bill) return null
  const locale = request.locale
  const t = TEXTS[locale]
  return toCustomer(
    context,
    t.bill.mailSubject(request.reference),
    lines(t.greeting(request.customerName), '', t.bill.mailIntro, signOff(context, locale)),
    [context.bill],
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
        : request.cancellationFee
          ? t.cancelled.feeDue(config.freeCancellationHours, amount)
          : request.paymentStatus === 'paid'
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
        : request.cancellationFee
          ? t.operator.cancelledLate(amount)
          : t.operator.cancelledInTime,
      appointment && !request.cancellationFee && request.paymentStatus === 'paid'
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

/** Tells the operator that a confirmation went out without its QR-bill. */
export function billAlert(locale: Locale, settings: MailSettings, reference: string): MailMessage {
  const t = TEXTS[locale].alerts
  return {
    to: settings.operatorEmail,
    subject: t.billSubject(reference),
    text: t.billText(reference, adminUrl(settings, 'settings')),
  }
}
