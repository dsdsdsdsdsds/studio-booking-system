import type { RequestRecord, MailKind } from '../requests/repository'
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

/** Texts in Swiss German spelling, informal address («du», decision of 2026-12-07). One place to adjust the wording. */
function lines(...parts: (string | null | false | undefined)[]): string {
  return parts.filter((part): part is string => typeof part === 'string').join('\n')
}

function summary(context: MailContext, place: string): string {
  const { request, offer, location } = context
  return lines(
    `  Angebot:        ${offer.name} (${request.durationMinutes} Min.)`,
    `  Termin:         ${formatAppointment(request.startsAt, request.endsAt, location.timezone)}`,
    `  Ort:            ${place}`,
    `  Preis:          ${formatMoney(request.amountRappen, request.currency)}`,
    `  Anfragenummer:  ${request.reference}`,
  )
}

/** Before the confirmation only the approximate location is named, never the address (K8). */
function approximatePlace(context: MailContext): string {
  const area = context.studio?.areaDescription
  return area ? `${context.location.name} (${area})` : context.location.name
}

function signOff(context: MailContext): string {
  return lines('', 'Freundliche Grüsse', context.config.tenantName)
}

function newRequestHint(context: MailContext): string | null {
  const url = context.settings.bookingPageUrl
  return url ? lines('', `Eine neue Anfrage kannst du jederzeit hier stellen: ${url}`) : null
}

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
  const deadline = request.expiresAt
    ? `Ich melde mich bis ${formatDeadline(request.expiresAt, location.timezone)} bei dir.`
    : 'Ich melde mich so rasch wie möglich bei dir.'
  return toCustomer(
    context,
    `Deine Anfrage ${request.reference} ist eingegangen`,
    lines(
      `Hallo ${request.customerName ?? ''}`.trimEnd(),
      '',
      'Vielen Dank für deine Anfrage. Sie ist eingegangen, aber noch nicht bestätigt.',
      '',
      summary(context, approximatePlace(context)),
      '',
      deadline,
      config.settings.pendingRequestsBlock
        ? 'Die Zeit ist bis dahin für dich vorgemerkt.'
        : 'Der Termin ist erst mit meiner Bestätigung fest; bis dahin kann die Zeit noch anderweitig vergeben werden.',
      'Die genaue Adresse erhältst du mit der Bestätigung.',
      signOff(context),
    ),
  )
}

function operatorNotice(context: MailContext): MailMessage {
  const { request, location, studio, offer } = context
  const room = studio?.rooms.find((r) => r.id === request.roomId)
  const when = formatAppointment(request.startsAt, request.endsAt, location.timezone)
  return {
    to: context.settings.operatorEmail,
    ...(request.customerEmail ? { replyTo: request.customerEmail } : {}),
    subject: `Neue Anfrage ${request.reference}: ${offer.name}, ${location.name}, ${when}`,
    text: lines(
      'Neue Anfrage über das Formular.',
      '',
      summary(context, location.name),
      '',
      `  Name:           ${request.customerName ?? '–'}`,
      `  E-Mail:         ${request.customerEmail ?? '–'}`,
      `  Telefon:        ${request.customerPhone ?? '–'}`,
      request.message ? `  Nachricht:      ${request.message}` : null,
      '',
      `Vorgesehenes Studio: ${studio ? studio.name : '–'}${room ? `, ${room.name}` : ''}`,
      studio?.bookingPortalUrl ? `Studio buchen: ${studio.bookingPortalUrl}` : null,
      '',
      'Bitte zuerst das Studio buchen, dann bestätigen.',
      '',
      `Bestätigen: ${context.manageUrl}?do=confirm`,
      `Ablehnen:   ${context.manageUrl}?do=decline`,
      '',
      request.expiresAt
        ? `Ohne Antwort verfällt die Anfrage am ${formatDeadline(request.expiresAt, location.timezone)}.`
        : null,
      context.config.settings.pendingRequestsBlock
        ? null
        : 'Die Zeit ist nicht reserviert: Weitere Anfragen für dieselbe Zeit sind möglich, bis eine bestätigt ist.',
    ),
  }
}

function confirmed(context: MailContext): MailMessage | null {
  const { request, location, studio, offer, config } = context
  const address = studio?.address ?? null
  const place = studio ? lines(studio.name + (address ? `, ${address}` : '')) : location.name
  const entry = buildCalendarEntry({
    uid: `${request.reference}@${new URL(context.settings.publicApiUrl).hostname}`,
    start: request.startsAt,
    end: request.endsAt,
    summary: `${offer.name} – ${config.tenantName}`,
    location: studio ? place : null,
    description: `Anfragenummer ${request.reference}`,
    createdAt: request.createdAt,
  })
  return toCustomer(
    context,
    `Bestätigt: ${offer.name} am ${formatAppointment(request.startsAt, request.endsAt, location.timezone)}`,
    lines(
      `Hallo ${request.customerName ?? ''}`.trimEnd(),
      '',
      'Dein Termin ist bestätigt. Ich freue mich auf dich.',
      '',
      summary(context, place),
      address ? null : lines('', 'Die genaue Adresse teile ich dir separat mit.'),
      '',
      'Den Termin findest du im Anhang als Kalendereintrag (.ics).',
      request.paymentStatus === 'not_applicable'
        ? 'Die Bezahlung erfolgt direkt über das Studio.'
        : 'Die Zahlungsinformationen erhältst du separat.',
      '',
      'Absage: kostenlos bis 24 Stunden vor dem Termin, danach wird der volle Betrag fällig.',
      'Für eine Absage antworte bitte auf diese E-Mail.',
      signOff(context),
    ),
    [{ filename: 'termin.ics', content: entry, contentType: 'text/calendar; charset=utf-8' }],
  )
}

function declined(context: MailContext): MailMessage | null {
  const { request } = context
  return toCustomer(
    context,
    `Deine Anfrage ${request.reference}`,
    lines(
      `Hallo ${request.customerName ?? ''}`.trimEnd(),
      '',
      'Vielen Dank für deine Anfrage. Leider kann ich den gewünschten Termin nicht bestätigen:',
      '',
      summary(context, approximatePlace(context)),
      context.note ? lines('', context.note) : null,
      newRequestHint(context),
      signOff(context),
    ),
  )
}

function expired(context: MailContext): MailMessage | null {
  const { request } = context
  return toCustomer(
    context,
    `Deine Anfrage ${request.reference} ist verfallen`,
    lines(
      `Hallo ${request.customerName ?? ''}`.trimEnd(),
      '',
      'Deine Anfrage konnte leider nicht innert der Frist bestätigt werden und ist verfallen:',
      '',
      summary(context, approximatePlace(context)),
      '',
      'Bitte entschuldige die Umstände.',
      newRequestHint(context),
      signOff(context),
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
