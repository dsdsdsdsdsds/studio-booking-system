import { DAY, MINUTE } from '@studio-booking/core'
import type { EpochMs } from '@studio-booking/core'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { html } from 'hono/html'
import {
  calendarToForm,
  maskExternalRef,
  parseCalendar,
  parseGeneral,
  parsePayment,
  paymentToForm,
  parseRules,
  settingsToForm,
} from '../admin/forms'
import type { FieldError, FormResult, FormValues } from '../admin/forms'
import type { CatalogRepository } from '../admin/catalog'
import type { AdminCalendarSource, AdminRepository, AdminSettings } from '../admin/repository'
import type { CalendarProvider, CalendarSource, CalendarSourceRole } from '../calendar/provider'
import { LOCALES } from '../i18n/locale'
import type { Locale } from '../i18n/locale'
import {
  signLoginToken,
  signSessionToken,
  verifyLoginToken,
  verifySessionToken,
} from '../links/tokens'
import { formatDeadline } from '../mail/format'
import type { Mailer } from '../mail/mailer'
import type { MailSettings } from '../mail/templates'
import type { Payments } from '../payment/payments'
import type { PaymentSettingsStore } from '../payment/settings'
import type { RequestsRepository } from '../requests/repository'
import type { SlotsRepository, TenantConfig } from '../slots/repository'
import { bookingRoutes } from './admin-booking'
import { catalogRoutes, catalogTitles } from './admin-catalog'
import { requestsOverviewRoutes, requestsTitle } from './admin-requests'
import { layout, respond, selectInput, textInput } from './pages'
import type { Page } from './pages'
import { RateLimiter } from './rate-limit'

export interface AdminRouteOptions {
  repository: SlotsRepository
  admin: AdminRepository
  catalog: CatalogRepository
  requests: RequestsRepository
  /** Request numbers for appointments the operator books herself. */
  generateReference: () => string
  /** Called after she booked one, so that the confirmation goes out at once. */
  onMailQueued?: () => void
  /** Asked whether payment is set up, for the overview. */
  payment: Payments
  /** The payment part's own settings, edited in the payment section of the settings page. */
  paymentSettings: PaymentSettingsStore
  calendar: CalendarProvider
  /** Sends the login link; it only ever goes to the operator's own address. */
  mailer: Mailer
  mail: MailSettings
  linkSecret: string
  tenantSlug: string
  now: () => EpochMs
}

const COOKIE = 'admin_session'
const LOGIN_LINK_VALIDITY = 15 * MINUTE
const SESSION_VALIDITY = 7 * DAY
const ROLES: CalendarSourceRole[] = ['room', 'own_availability', 'own_blocked']
const OPTION_FIELDS = ['tentative', 'allDay', 'freeMarked', 'declined'] as const

/** Wording of the settings pages per language (`settings.operator_locale`). */
const en = {
  title: 'Settings',
  nav: { overview: 'Overview', settings: 'Settings', calendars: 'Calendars', logout: 'Log out' },
  login: {
    title: 'Log in',
    hint: (email: string) =>
      `You log in with a link that is sent to ${email}. It is valid for 15 minutes and works once.`,
    send: 'Send login link',
    sent: 'If e-mail delivery is set up, the link is on its way. Please check your inbox.',
    tooMany: 'Too many attempts. Please wait a few minutes.',
    confirmTitle: 'Log in to the settings',
    confirm: 'Log in',
    invalid: 'This login link is invalid, has expired or has already been used.',
    again: 'Request a new link',
    mailSubject: 'Login link for the settings',
    mailText: (url: string) =>
      [
        'With this link you log in to the settings of your booking system:',
        url,
        '',
        'The link is valid for 15 minutes and works once.',
        'If you did not ask for it, you can ignore this e-mail.',
      ].join('\n'),
  },
  saved: 'Saved.',
  failed: 'Not saved – please check the marked fields.',
  save: 'Save',
  errors: {
    required: 'Please fill in this field.',
    url: 'Please enter a complete web address (https://…).',
    number: 'Please enter a number in the allowed range.',
    iban: 'This is not a valid IBAN of a Swiss or Liechtenstein account.',
    vat_number: 'Please enter the number as CHE-123.456.789.',
    vat_rate: 'Please enter the rate in percent, for example 8.1.',
    payee_first: 'VAT details need the account details first.',
    reminder: 'The reminder must be earlier than the answer deadline (0 = no reminder).',
    calendar_url: 'Please enter the complete link of the calendar (https://…).',
    calendar_id: 'Please enter the calendar ID without spaces.',
    choice: 'Please choose one of the options.',
  } satisfies Record<FieldError, string>,
  overview: {
    title: 'Overview',
    ok: 'Everything needed is set up.',
    todo: 'Still to do',
    billOff:
      'Payment: not set up – confirmations announce the payment details separately (Settings → Payment).',
    billOn: 'Payment: set up.',
    noTerms: 'No link to the terms and conditions.',
    noPrivacy: 'No link to the privacy policy.',
    roomsWithout: (rooms: string) => `Rooms without a calendar (count as occupied): ${rooms}`,
    studiosClosed: (studios: string) =>
      `Studios without opening hours (nothing is offered): ${studios}`,
    studiosNoAddress: (studios: string) =>
      `Studios without an address (missing in the confirmation): ${studios}`,
    noAvailability: (locations: string) =>
      `No «available» calendar for: ${locations} – no times are offered there.`,
    failing: (count: number) => `${count} calendar(s) could not be read the last time.`,
    neverRead: (count: number) => `${count} calendar(s) have never been read yet.`,
  },
  general: {
    title: 'Language and links',
    operatorLocale: 'Language of your e-mails and pages',
    privacyUrl: 'Link to the privacy policy',
    termsUrl: 'Link to the terms and conditions',
    urlHint: 'Shown in the form next to the consent. Empty = no link.',
  },
  languages: { en: 'English', de: 'German' } satisfies Record<Locale, string>,
  rules: {
    title: 'Rules',
    availabilityMode: 'Your own availability',
    modes: {
      calendars: 'Only in the windows of the «available» calendars',
      unless_blocked: 'Always, unless a «blocked» calendar has an entry',
    },
    pendingRequestsBlock: 'An open request already holds its time (otherwise only a confirmation)',
    minLeadHours: 'Earliest appointment (hours from now)',
    horizonDays: 'Bookable ahead (days)',
    travelBufferMinutes: 'Travel time between locations (minutes)',
    requestExpiryHours: 'Answer deadline for requests (hours)',
    expiryReminderHours: 'Reminder before a request expires (hours, 0 = none)',
    freeCancellationHours: 'Free cancellation until (hours before the appointment)',
    seriesCancellationDays:
      'Series: an appointment is made up for if cancelled at least (days before it)',
  },
  payment: {
    title: 'Payment',
    hint: 'Printed on the QR-bill in the confirmation. Without name, IBAN, postal code and town no bill is created.',
    payeeName: 'Name',
    payeeIban: 'IBAN or QR-IBAN',
    payeeStreet: 'Street',
    payeeBuildingNumber: 'Number',
    payeePostalCode: 'Postal code',
    payeeCity: 'Town',
    payeeCountry: 'Country (two letters)',
    vatNumber: 'VAT number',
    vatRatePercent: 'VAT rate in percent (contained in the prices)',
    vatHint: 'Leave both empty if you are not liable for VAT.',
    collectingTitle: 'Studios that charge their customers themselves',
    collectingHint:
      'For appointments in a ticked studio you send no bill and keep no payment status; the confirmation says that payment is made through the studio.',
  },
  calendars: {
    title: 'Calendars',
    intro:
      'Calendars are only ever read. A room without a calendar, or one that cannot be read, counts as occupied.',
    roles: {
      room: 'Room calendars (studios)',
      own_availability: '«Available» calendars (yours)',
      own_blocked: '«Blocked» calendars (yours)',
    } satisfies Record<CalendarSourceRole, string>,
    add: {
      room: 'Add a room calendar',
      own_availability: 'Add an «available» calendar',
      own_blocked: 'Add a «blocked» calendar',
    } satisfies Record<CalendarSourceRole, string>,
    none: 'None yet.',
    allLocations: 'All locations',
    types: { ical: 'iCal link', google: 'Google Calendar' },
    semantics: { busy: 'Entries mean occupied', free: 'Entries mean free (release windows)' },
    lastRead: (when: string) => `Last read: ${when}`,
    neverRead: 'Not read yet',
    error: (message: string) => `Last attempt failed: ${message}`,
    edit: 'Edit',
    test: 'Read now',
    delete: 'Remove',
    tested: (events: number) =>
      `The calendar could be read: ${events} entries in the next 6 weeks.`,
    testFailed: 'The calendar could not be read. Please check the link or the sharing.',
    deleted: 'The calendar has been removed.',
    roomTaken: 'This room already has a calendar. Edit or remove that one.',
    notFound: 'This calendar does not exist (any more).',
    formNew: 'New calendar',
    formEdit: 'Edit calendar',
    type: 'Kind of calendar',
    externalRef: 'Link (iCal) or calendar ID (Google)',
    refHint: 'Treat this like a password. It is never shown in full again.',
    refKeep: (masked: string) => `Stored: ${masked}. Leave empty to keep it.`,
    roomId: 'Room',
    locationId: 'Applies to',
    semanticsLabel: 'Meaning of the entries',
    optionsTitle: 'Doubtful entries',
    optionsHint: 'Standard is the careful choice: such entries block time, but never offer time.',
    options: {
      tentative: 'Tentative entries',
      allDay: 'All-day entries',
      freeMarked: 'Entries marked as «free»',
      declined: 'Declined invitations (Google only)',
    } satisfies Record<(typeof OPTION_FIELDS)[number], string>,
    choices: { '': 'Standard (careful)', yes: 'count', no: 'do not count' },
    back: 'Back to the calendars',
  },
}

const de: typeof en = {
  title: 'Einstellungen',
  nav: {
    overview: 'Übersicht',
    settings: 'Einstellungen',
    calendars: 'Kalender',
    logout: 'Abmelden',
  },
  login: {
    title: 'Anmelden',
    hint: (email) =>
      `Du meldest dich mit einem Link an, der an ${email} geschickt wird. Er gilt 15 Minuten und funktioniert einmal.`,
    send: 'Anmeldelink senden',
    sent: 'Wenn der E-Mail-Versand eingerichtet ist, ist der Link unterwegs. Bitte schau in dein Postfach.',
    tooMany: 'Zu viele Versuche. Bitte warte ein paar Minuten.',
    confirmTitle: 'Bei den Einstellungen anmelden',
    confirm: 'Anmelden',
    invalid: 'Dieser Anmeldelink ist ungültig, abgelaufen oder wurde schon benutzt.',
    again: 'Neuen Link anfordern',
    mailSubject: 'Anmeldelink für die Einstellungen',
    mailText: (url) =>
      [
        'Mit diesem Link meldest du dich bei den Einstellungen deines Buchungssystems an:',
        url,
        '',
        'Der Link gilt 15 Minuten und funktioniert einmal.',
        'Hast du ihn nicht angefordert, kannst du diese E-Mail ignorieren.',
      ].join('\n'),
  },
  saved: 'Gespeichert.',
  failed: 'Nicht gespeichert – bitte prüfe die markierten Felder.',
  save: 'Speichern',
  errors: {
    required: 'Bitte fülle dieses Feld aus.',
    url: 'Bitte gib eine vollständige Webadresse an (https://…).',
    number: 'Bitte gib eine Zahl im erlaubten Bereich an.',
    iban: 'Das ist keine gültige IBAN eines Kontos in der Schweiz oder in Liechtenstein.',
    vat_number: 'Bitte gib die Nummer in der Form CHE-123.456.789 an.',
    vat_rate: 'Bitte gib den Satz in Prozent an, zum Beispiel 8.1.',
    payee_first: 'Für die MWST-Angaben braucht es zuerst die Kontoangaben.',
    reminder: 'Die Erinnerung muss vor der Antwortfrist liegen (0 = keine Erinnerung).',
    calendar_url: 'Bitte gib den vollständigen Link des Kalenders an (https://…).',
    calendar_id: 'Bitte gib die Kalender-ID ohne Leerzeichen an.',
    choice: 'Bitte wähle eine der Möglichkeiten.',
  },
  overview: {
    title: 'Übersicht',
    ok: 'Alles Nötige ist eingerichtet.',
    todo: 'Noch zu erledigen',
    billOff:
      'Bezahlung: nicht eingerichtet – Zusagen kündigen die Zahlungsinformationen separat an (Einstellungen → Bezahlung).',
    billOn: 'Bezahlung: eingerichtet.',
    noTerms: 'Kein Link zu den AGB.',
    noPrivacy: 'Kein Link zur Datenschutzerklärung.',
    roomsWithout: (rooms) => `Räume ohne Kalender (gelten als belegt): ${rooms}`,
    studiosClosed: (studios) =>
      `Studios ohne Öffnungszeiten (es wird nichts angeboten): ${studios}`,
    studiosNoAddress: (studios) => `Studios ohne Adresse (fehlt in der Zusage): ${studios}`,
    noAvailability: (locations) =>
      `Kein «Verfügbar»-Kalender für: ${locations} – dort werden keine Zeiten angeboten.`,
    failing: (count) => `${count} Kalender konnte(n) beim letzten Mal nicht gelesen werden.`,
    neverRead: (count) => `${count} Kalender wurde(n) noch nie gelesen.`,
  },
  general: {
    title: 'Sprache und Links',
    operatorLocale: 'Sprache deiner E-Mails und Seiten',
    privacyUrl: 'Link zur Datenschutzerklärung',
    termsUrl: 'Link zu den AGB',
    urlHint: 'Erscheint im Formular bei der Einwilligung. Leer = kein Link.',
  },
  languages: { en: 'Englisch', de: 'Deutsch' },
  rules: {
    title: 'Regeln',
    availabilityMode: 'Deine eigene Verfügbarkeit',
    modes: {
      calendars: 'Nur in den Fenstern der «Verfügbar»-Kalender',
      unless_blocked: 'Immer, ausser ein «Blockiert»-Kalender hat einen Eintrag',
    },
    pendingRequestsBlock: 'Schon eine offene Anfrage hält ihre Zeit frei (sonst erst die Zusage)',
    minLeadHours: 'Frühester Termin (Stunden ab jetzt)',
    horizonDays: 'Buchbar im Voraus (Tage)',
    travelBufferMinutes: 'Reisezeit zwischen den Standorten (Minuten)',
    requestExpiryHours: 'Antwortfrist für Anfragen (Stunden)',
    expiryReminderHours: 'Erinnerung, bevor eine Anfrage verfällt (Stunden, 0 = keine)',
    freeCancellationHours: 'Kostenlose Absage bis (Stunden vor dem Termin)',
    seriesCancellationDays: 'Serie: Ein Termin wird nachgeholt bei Absage mindestens (Tage vorher)',
  },
  payment: {
    title: 'Bezahlung',
    hint: 'Steht auf der QR-Rechnung in der Zusage. Ohne Name, IBAN, PLZ und Ort wird keine Rechnung erzeugt.',
    payeeName: 'Name',
    payeeIban: 'IBAN oder QR-IBAN',
    payeeStreet: 'Strasse',
    payeeBuildingNumber: 'Nummer',
    payeePostalCode: 'PLZ',
    payeeCity: 'Ort',
    payeeCountry: 'Land (zwei Buchstaben)',
    vatNumber: 'MWST-Nummer',
    vatRatePercent: 'MWST-Satz in Prozent (in den Preisen enthalten)',
    vatHint: 'Beides leer lassen, wenn du nicht MWST-pflichtig bist.',
    collectingTitle: 'Studios, die dem Kunden selbst verrechnen',
    collectingHint:
      'Für Termine in einem angekreuzten Studio verschickst du keine Rechnung und führst keinen Zahlungsstatus; in der Zusage steht, dass über das Studio bezahlt wird.',
  },
  calendars: {
    title: 'Kalender',
    intro:
      'Kalender werden immer nur gelesen. Ein Raum ohne Kalender oder mit einem nicht lesbaren Kalender gilt als belegt.',
    roles: {
      room: 'Raumkalender (Studios)',
      own_availability: '«Verfügbar»-Kalender (deine)',
      own_blocked: '«Blockiert»-Kalender (deine)',
    },
    add: {
      room: 'Raumkalender hinzufügen',
      own_availability: '«Verfügbar»-Kalender hinzufügen',
      own_blocked: '«Blockiert»-Kalender hinzufügen',
    },
    none: 'Noch keiner.',
    allLocations: 'Alle Standorte',
    types: { ical: 'iCal-Link', google: 'Google Calendar' },
    semantics: {
      busy: 'Einträge bedeuten belegt',
      free: 'Einträge bedeuten frei (Freigabefenster)',
    },
    lastRead: (when) => `Zuletzt gelesen: ${when}`,
    neverRead: 'Noch nicht gelesen',
    error: (message) => `Letzter Versuch gescheitert: ${message}`,
    edit: 'Bearbeiten',
    test: 'Jetzt lesen',
    delete: 'Entfernen',
    tested: (events) =>
      `Der Kalender konnte gelesen werden: ${events} Einträge in den nächsten 6 Wochen.`,
    testFailed: 'Der Kalender konnte nicht gelesen werden. Bitte prüfe den Link oder die Freigabe.',
    deleted: 'Der Kalender ist entfernt.',
    roomTaken: 'Dieser Raum hat schon einen Kalender. Bearbeite oder entferne diesen.',
    notFound: 'Diesen Kalender gibt es nicht (mehr).',
    formNew: 'Neuer Kalender',
    formEdit: 'Kalender bearbeiten',
    type: 'Art des Kalenders',
    externalRef: 'Link (iCal) oder Kalender-ID (Google)',
    refHint: 'Behandle das wie ein Passwort. Es wird nie mehr vollständig angezeigt.',
    refKeep: (masked) => `Gespeichert: ${masked}. Leer lassen, um es zu behalten.`,
    roomId: 'Raum',
    locationId: 'Gilt für',
    semanticsLabel: 'Bedeutung der Einträge',
    optionsTitle: 'Zweifelhafte Einträge',
    optionsHint:
      'Standard ist die vorsichtige Wahl: Solche Einträge sperren Zeit, geben aber nie Zeit frei.',
    options: {
      tentative: 'Vorläufige Einträge',
      allDay: 'Ganztägige Einträge',
      freeMarked: 'Als «frei» markierte Einträge',
      declined: 'Abgelehnte Einladungen (nur Google)',
    },
    choices: { '': 'Standard (vorsichtig)', yes: 'zählen', no: 'nicht zählen' },
    back: 'Zurück zu den Kalendern',
  },
}

const TEXTS: Record<Locale, typeof en> = { en, de }
type Texts = typeof en
type Errors = Record<string, FieldError>

function textField(
  t: Texts,
  name: string,
  label: string,
  values: FormValues,
  errors: Errors,
  hint?: string,
): Page {
  const error = errors[name]
  return textInput(name, label, values[name] ?? '', { hint, error: error && t.errors[error] })
}

function selectField(
  t: Texts,
  name: string,
  label: string,
  choices: [value: string, label: string][],
  values: FormValues,
  errors: Errors,
): Page {
  const error = errors[name]
  return selectInput(name, label, choices, values[name] ?? '', error && t.errors[error])
}

function frame(t: Texts, locale: Locale, title: string, body: Page, loggedIn = true): Page {
  return layout(
    locale,
    `${title} – ${t.title}`,
    html`${
        loggedIn
          ? html`<nav>
              <span>
                <a href="/admin">${t.nav.overview}</a> ·
                <a href="/admin/requests">${requestsTitle(locale)}</a> ·
                <a href="/admin/settings">${t.nav.settings}</a> ·
                <a href="/admin/calendars">${t.nav.calendars}</a> ·
                <a href="/admin/studios">${catalogTitles(locale).studios}</a> ·
                <a href="/admin/offers">${catalogTitles(locale).offers}</a>
              </span>
              <form method="post" action="/admin/logout" class="inline">
                <button type="submit" class="link">${t.nav.logout}</button>
              </form>
            </nav>`
          : ''
      }
      <h1>${title}</h1>
      ${body}`,
  )
}

/** Rooms with a label that tells them apart: «Zug – Studio Mojo – Raum 1». */
function roomLabels(config: TenantConfig): [id: string, label: string][] {
  return config.locations.flatMap((location) =>
    location.studios.flatMap((studio) =>
      studio.rooms.map((room): [string, string] => [
        room.id,
        `${location.name} – ${studio.name} – ${room.name}`,
      ]),
    ),
  )
}

function overviewPage(
  t: Texts,
  config: TenantConfig,
  settings: AdminSettings,
  sources: AdminCalendarSource[],
  billActive: boolean,
): Page {
  const withCalendar = new Set(sources.filter((s) => s.role === 'room').map((s) => s.roomId))
  const roomsWithout = roomLabels(config).filter(([id]) => !withCalendar.has(id))
  const availability = sources.filter((s) => s.role === 'own_availability')
  const withoutAvailability =
    settings.availabilityMode === 'calendars'
      ? config.locations.filter(
          (l) =>
            l.status === 'active' &&
            !availability.some((s) => s.locationId === null || s.locationId === l.id),
        )
      : []
  const studios = config.locations.filter((l) => l.status === 'active').flatMap((l) => l.studios)
  const closed = studios.filter((s) => s.openingHours.length === 0).map((s) => s.name)
  const noAddress = studios.filter((s) => !s.address).map((s) => s.name)
  const failing = sources.filter((s) => s.lastSyncError !== null).length
  const neverRead = sources.filter((s) => s.lastSyncedAt === null && s.lastSyncError === null)
  const todo = [
    billActive ? null : t.overview.billOff,
    settings.termsUrl ? null : t.overview.noTerms,
    settings.privacyUrl ? null : t.overview.noPrivacy,
    roomsWithout.length > 0
      ? t.overview.roomsWithout(roomsWithout.map(([, label]) => label).join(', '))
      : null,
    closed.length > 0 ? t.overview.studiosClosed(closed.join(', ')) : null,
    noAddress.length > 0 ? t.overview.studiosNoAddress(noAddress.join(', ')) : null,
    withoutAvailability.length > 0
      ? t.overview.noAvailability(withoutAvailability.map((l) => l.name).join(', '))
      : null,
    failing > 0 ? t.overview.failing(failing) : null,
    neverRead.length > 0 ? t.overview.neverRead(neverRead.length) : null,
  ].filter((item): item is string => item !== null)
  return html`${
    todo.length === 0
      ? html`<p class="notice">${t.overview.ok}</p>`
      : html`<h2>${t.overview.todo}</h2>
          <ul>
            ${todo.map((item) => html`<li>${item}</li>`)}
          </ul>`
  }
  ${billActive ? html`<p>${t.overview.billOn}</p>` : ''}`
}

function settingsPage(
  t: Texts,
  values: FormValues,
  errors: Errors,
  notice: 'saved' | 'failed' | null,
  /** Studios by ID, for the payment section. */
  studios: [id: string, label: string][],
): Page {
  const field = (name: string, label: string, hint?: string) =>
    textField(t, name, label, values, errors, hint)
  const submit = (section: string) =>
    html`<input type="hidden" name="section" value="${section}" />
      <button type="submit">${t.save}</button>`
  return html`${
      notice === 'saved'
        ? html`<p class="notice">${t.saved}</p>`
        : notice === 'failed'
          ? html`<p class="notice error">${t.failed}</p>`
          : ''
    }
    <h2>${t.general.title}</h2>
    <form method="post">
      ${selectField(
        t,
        'operatorLocale',
        t.general.operatorLocale,
        LOCALES.map((l): [string, string] => [l, t.languages[l]]),
        values,
        errors,
      )}
      ${field('termsUrl', t.general.termsUrl)}
      ${field('privacyUrl', t.general.privacyUrl, t.general.urlHint)} ${submit('general')}
    </form>
    <h2>${t.payment.title}</h2>
    <form method="post">
      <p class="hint">${t.payment.hint}</p>
      ${field('payeeName', t.payment.payeeName)} ${field('payeeIban', t.payment.payeeIban)}
      ${field('payeeStreet', t.payment.payeeStreet)}
      ${field('payeeBuildingNumber', t.payment.payeeBuildingNumber)}
      ${field('payeePostalCode', t.payment.payeePostalCode)}
      ${field('payeeCity', t.payment.payeeCity)} ${field('payeeCountry', t.payment.payeeCountry)}
      ${field('vatNumber', t.payment.vatNumber)}
      ${field('vatRatePercent', t.payment.vatRatePercent, t.payment.vatHint)}
      ${
        studios.length > 0
          ? html`<h3>${t.payment.collectingTitle}</h3>
              <p class="hint">${t.payment.collectingHint}</p>
              ${studios.map(
                ([id, label]) =>
                  html`<p>
                    <label
                      ><input
                        type="checkbox"
                        name="collects_${id}"
                        ${values[`collects_${id}`] ? html`checked` : ''}
                      />
                      ${label}</label
                    >
                  </p>`,
              )}`
          : ''
      }
      ${submit('payment')}
    </form>
    <h2>${t.rules.title}</h2>
    <form method="post">
      ${selectField(
        t,
        'availabilityMode',
        t.rules.availabilityMode,
        [
          ['calendars', t.rules.modes.calendars],
          ['unless_blocked', t.rules.modes.unless_blocked],
        ],
        values,
        errors,
      )}
      <p>
        <label
          ><input
            type="checkbox"
            name="pendingRequestsBlock"
            ${values.pendingRequestsBlock ? html`checked` : ''}
          />
          ${t.rules.pendingRequestsBlock}</label
        >
      </p>
      ${field('minLeadHours', t.rules.minLeadHours)} ${field('horizonDays', t.rules.horizonDays)}
      ${field('travelBufferMinutes', t.rules.travelBufferMinutes)}
      ${field('requestExpiryHours', t.rules.requestExpiryHours)}
      ${field('expiryReminderHours', t.rules.expiryReminderHours)}
      ${field('freeCancellationHours', t.rules.freeCancellationHours)}
      ${field('seriesCancellationDays', t.rules.seriesCancellationDays)} ${submit('rules')}
    </form>`
}

function calendarsPage(
  t: Texts,
  locale: Locale,
  config: TenantConfig,
  sources: AdminCalendarSource[],
  notice: Page | '',
): Page {
  const rooms = new Map(roomLabels(config))
  const target = (source: AdminCalendarSource): string | null =>
    source.role === 'room'
      ? (rooms.get(source.roomId ?? '') ?? '–')
      : source.role === 'own_availability'
        ? (config.locations.find((l) => l.id === source.locationId)?.name ??
          t.calendars.allLocations)
        : null
  return html`<p>${t.calendars.intro}</p>
    ${notice}
    ${ROLES.map((role) => {
      const ofRole = sources.filter((s) => s.role === role)
      return html`<h2>${t.calendars.roles[role]}</h2>
        ${
          ofRole.length === 0
            ? html`<p class="muted">${t.calendars.none}</p>`
            : ofRole.map(
                (source) =>
                  html`<div class="card">
                    <strong>${target(source) ?? t.calendars.roles[role]}</strong><br />
                    ${t.calendars.types[source.type]}: ${maskExternalRef(source)}
                    ${role === 'room' ? html`<br />${t.calendars.semantics[source.semantics]}` : ''}
                    <br />
                    ${
                      source.lastSyncedAt !== null
                        ? t.calendars.lastRead(
                            formatDeadline(source.lastSyncedAt, config.timezone, locale),
                          )
                        : t.calendars.neverRead
                    }
                    ${
                      source.lastSyncError !== null
                        ? html`<br /><span class="field-error"
                              >${t.calendars.error(source.lastSyncError)}</span
                            >`
                        : ''
                    }
                    <div class="actions">
                      <a href="/admin/calendars/${source.id}">${t.calendars.edit}</a>
                      <form
                        method="post"
                        action="/admin/calendars/${source.id}/test"
                        class="inline"
                      >
                        <button type="submit" class="link">${t.calendars.test}</button>
                      </form>
                      <form
                        method="post"
                        action="/admin/calendars/${source.id}/delete"
                        class="inline"
                      >
                        <button type="submit" class="link">${t.calendars.delete}</button>
                      </form>
                    </div>
                  </div>`,
              )
        }
        <p><a href="/admin/calendars/new?role=${role}">${t.calendars.add[role]}</a></p>`
    })}`
}

function calendarForm(
  t: Texts,
  config: TenantConfig,
  role: CalendarSourceRole,
  values: FormValues,
  errors: Errors,
  stored: AdminCalendarSource | null,
  failure: 'failed' | 'roomTaken' | null,
): Page {
  return html`<p class="muted">${t.calendars.roles[role]}</p>
    ${
      failure
        ? html`<p class="notice error">
            ${failure === 'roomTaken' ? t.calendars.roomTaken : t.failed}
          </p>`
        : ''
    }
    <form method="post">
      ${
        role === 'room'
          ? selectField(t, 'roomId', t.calendars.roomId, roomLabels(config), values, errors)
          : ''
      }
      ${
        role === 'own_availability'
          ? selectField(
              t,
              'locationId',
              t.calendars.locationId,
              [
                ['', t.calendars.allLocations],
                ...config.locations.map((l): [string, string] => [l.id, l.name]),
              ],
              values,
              errors,
            )
          : ''
      }
      ${selectField(
        t,
        'type',
        t.calendars.type,
        [
          ['ical', t.calendars.types.ical],
          ['google', t.calendars.types.google],
        ],
        values,
        errors,
      )}
      ${textField(
        t,
        'externalRef',
        t.calendars.externalRef,
        values,
        errors,
        stored ? t.calendars.refKeep(maskExternalRef(stored)) : t.calendars.refHint,
      )}
      ${
        role === 'room'
          ? selectField(
              t,
              'semantics',
              t.calendars.semanticsLabel,
              [
                ['busy', t.calendars.semantics.busy],
                ['free', t.calendars.semantics.free],
              ],
              values,
              errors,
            )
          : ''
      }
      <h2>${t.calendars.optionsTitle}</h2>
      <p class="hint">${t.calendars.optionsHint}</p>
      ${OPTION_FIELDS.map((name) =>
        selectField(
          t,
          name,
          t.calendars.options[name],
          [
            ['', t.calendars.choices['']],
            ['yes', t.calendars.choices.yes],
            ['no', t.calendars.choices.no],
          ],
          values,
          errors,
        ),
      )}
      <button type="submit">${t.save}</button>
    </form>
    <p><a href="/admin/calendars">${t.calendars.back}</a></p>`
}

/** The configured calendar with this ID, wherever it is used. */
function findSource(config: TenantConfig, id: string): CalendarSource | null {
  const all = [
    ...config.blockedSources,
    ...config.locations.flatMap((l) => [
      ...l.availabilitySources,
      ...l.studios.flatMap((s) =>
        s.rooms.flatMap((r) => (r.calendarSource ? [r.calendarSource] : [])),
      ),
    ]),
  ]
  return all.find((source) => source.id === id) ?? null
}

async function formValues(c: Context): Promise<FormValues> {
  const body = await c.req.parseBody()
  const values: FormValues = {}
  for (const [name, value] of Object.entries(body)) {
    if (typeof value === 'string') values[name] = value
  }
  return values
}

/**
 * Settings pages for the operator (Pflichtenheft A7, A8): language and links, payee of the
 * QR-bill, rules and calendars – so that nothing has to be set in the database by hand.
 *
 * Login without a password: a link is sent to the operator's own address (`OPERATOR_EMAIL`),
 * valid for 15 minutes and usable once; opening it shows a button (GET never changes anything),
 * the button starts a session kept in a signed cookie for 7 days. Forms are only accepted from
 * this site itself (cookie `SameSite=Strict` plus a check of `Sec-Fetch-Site` resp. `Origin`).
 */
export function adminRoute(options: AdminRouteOptions) {
  const loginLimiter = new RateLimiter({ limit: 3, windowMs: 15 * MINUTE })
  /** Login links that have been used, until they would have expired anyway. */
  const used = new Map<string, EpochMs>()
  const secure = options.mail.publicApiUrl.startsWith('https://')
  const ownOrigin = new URL(options.mail.publicApiUrl).origin

  const load = async () => {
    const config = await options.repository.loadTenantConfig(options.tenantSlug)
    const settings = config ? await options.admin.getSettings(config.tenantId) : null
    if (!config || !settings) throw new Error('Tenant is not set up')
    return { config, settings, locale: settings.operatorLocale, t: TEXTS[settings.operatorLocale] }
  }
  const redirect = (c: Context, path: string) => c.redirect(path, 303)

  const app = new Hono()

  app.use('*', bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.text('Too large', 413) }))

  // Forms are only accepted from this site. Browsers say where a request comes from in
  // `Sec-Fetch-Site`; `Origin` is only a fallback, because with `Referrer-Policy: no-referrer`
  // (set on every page here) a form sends `Origin: null` even to its own site.
  app.use('*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      const site = c.req.header('sec-fetch-site')
      const origin = c.req.header('origin')
      const own = site
        ? site === 'same-origin' || site === 'none'
        : !origin ||
          origin === 'null' ||
          origin === ownOrigin ||
          origin === new URL(c.req.url).origin
      if (!own) return c.text('Forbidden', 403)
    }
    return next()
  })

  app.get('/login', async (c) => {
    const { t, locale } = await load()
    const state = c.req.query('sent') ? 'sent' : c.req.query('failed') ? 'tooMany' : null
    return respond(
      c,
      frame(
        t,
        locale,
        t.login.title,
        html`${
            state === 'sent'
              ? html`<p class="notice">${t.login.sent}</p>`
              : state === 'tooMany'
                ? html`<p class="notice error">${t.login.tooMany}</p>`
                : ''
          }
          <p>${t.login.hint(options.mail.operatorEmail)}</p>
          <form method="post"><button type="submit">${t.login.send}</button></form>`,
        false,
      ),
    )
  })

  app.post('/login', async (c) => {
    const { t } = await load()
    const now = options.now()
    // One limit for everybody: the link only ever goes to one address.
    if (!loginLimiter.check('login', now).allowed) return redirect(c, '/admin/login?failed=1')
    const token = signLoginToken(options.tenantSlug, now + LOGIN_LINK_VALIDITY, options.linkSecret)
    const url = `${options.mail.publicApiUrl.replace(/\/+$/, '')}/admin/session/${token}`
    try {
      await options.mailer.send({
        to: options.mail.operatorEmail,
        subject: t.login.mailSubject,
        text: t.login.mailText(url),
      })
    } catch {
      console.error('Could not send the login link.')
    }
    return redirect(c, '/admin/login?sent=1')
  })

  const loginToken = (c: Context): string | null => {
    const token = c.req.param('token') ?? ''
    const now = options.now()
    for (const [key, expiry] of used) if (expiry <= now) used.delete(key)
    const subject = verifyLoginToken(token, now, options.linkSecret)
    return subject === options.tenantSlug && !used.has(token) ? token : null
  }
  const invalidLogin = async (c: Context) => {
    const { t, locale } = await load()
    return respond(
      c,
      frame(
        t,
        locale,
        t.login.title,
        html`<p class="notice error">${t.login.invalid}</p>
          <p><a href="/admin/login">${t.login.again}</a></p>`,
        false,
      ),
      404,
    )
  }

  // Opening the link only shows a button: mail scanners and previews must not use it up.
  app.get('/session/:token', async (c) => {
    if (!loginToken(c)) return invalidLogin(c)
    const { t, locale } = await load()
    return respond(
      c,
      frame(
        t,
        locale,
        t.login.confirmTitle,
        html`<form method="post"><button type="submit">${t.login.confirm}</button></form>`,
        false,
      ),
    )
  })

  app.post('/session/:token', async (c) => {
    const token = loginToken(c)
    if (!token) return invalidLogin(c)
    const now = options.now()
    used.set(token, now + LOGIN_LINK_VALIDITY)
    setCookie(
      c,
      COOKIE,
      signSessionToken(options.tenantSlug, now + SESSION_VALIDITY, options.linkSecret),
      {
        path: '/admin',
        httpOnly: true,
        sameSite: 'Strict',
        secure,
        maxAge: SESSION_VALIDITY / 1000,
      },
    )
    return redirect(c, '/admin')
  })

  app.post('/logout', (c) => {
    deleteCookie(c, COOKIE, { path: '/admin' })
    return redirect(c, '/admin/login')
  })

  // Everything below needs a session.
  app.use('*', async (c, next) => {
    const session = getCookie(c, COOKIE) ?? ''
    if (verifySessionToken(session, options.now(), options.linkSecret) !== options.tenantSlug) {
      return redirect(c, '/admin/login')
    }
    return next()
  })

  app.route(
    '/',
    requestsOverviewRoutes({
      ...options,
      load,
      page: (c, locale, title, body) => respond(c, frame(TEXTS[locale], locale, title, body)),
    }),
  )
  app.route(
    '/',
    bookingRoutes({
      service: options,
      tenantSlug: options.tenantSlug,
      mail: options.mail,
      linkSecret: options.linkSecret,
      onMailQueued: options.onMailQueued,
      load,
      page: (c, locale, title, body, status) =>
        respond(c, frame(TEXTS[locale], locale, title, body), status),
    }),
  )
  // How many confirmed appointments still lie ahead in a studio or room (warning before removal).
  const appointmentsAhead = async (
    tenantId: string,
    where: { studioId?: string; roomId?: string },
  ) =>
    (await options.requests.listCurrent(tenantId, options.now(), [])).filter(
      (r) =>
        r.status === 'confirmed' &&
        (where.studioId === undefined || r.studioId === where.studioId) &&
        (where.roomId === undefined || r.roomId === where.roomId),
    ).length
  app.route(
    '/',
    catalogRoutes({
      appointmentsAhead,
      catalog: options.catalog,
      load,
      page: (c, locale, title, body, status) =>
        respond(c, frame(TEXTS[locale], locale, title, body), status),
      formValues,
    }),
  )

  app.get('/', async (c) => {
    const { t, locale, config, settings } = await load()
    const sources = await options.admin.listCalendarSources(config.tenantId)
    return respond(
      c,
      frame(
        t,
        locale,
        t.overview.title,
        overviewPage(t, config, settings, sources, await options.payment.ready(config.tenantId)),
      ),
    )
  })

  /** Studios with a label that tells them apart: «Zug – Studio Mojo». */
  const studioLabels = (config: TenantConfig): [string, string][] =>
    config.locations.flatMap((location) =>
      location.studios.map((studio): [string, string] => [
        studio.id,
        `${location.name} – ${studio.name}`,
      ]),
    )
  /** Everything the settings page shows: the booking part's settings and the payment part's own. */
  const storedForm = async (
    config: TenantConfig,
    settings: AdminSettings,
  ): Promise<FormValues> => ({
    ...settingsToForm(settings),
    ...paymentToForm(await options.paymentSettings.get(config.tenantId)),
  })

  app.get('/settings', async (c) => {
    const { t, locale, config, settings } = await load()
    const notice = c.req.query('saved') ? 'saved' : null
    return respond(
      c,
      frame(
        t,
        locale,
        t.nav.settings,
        settingsPage(t, await storedForm(config, settings), {}, notice, studioLabels(config)),
      ),
    )
  })

  app.post('/settings', async (c) => {
    const { t, locale, config, settings } = await load()
    const values = await formValues(c)
    const studios = studioLabels(config)
    const section = values.section ?? ''
    const again = async (errors: Errors) => {
      // Shown again with what was typed; the other sections keep their stored values.
      const stored = await storedForm(config, settings)
      // Boxes that were unticked are simply not sent: do not show the stored ticks instead.
      const unticked = Object.keys(stored).filter(
        (name) =>
          (section === 'payment' && name.startsWith('collects_')) ||
          (section === 'rules' && name === 'pendingRequestsBlock'),
      )
      const shown = { ...stored, ...Object.fromEntries(unticked.map((n) => [n, ''])), ...values }
      return respond(
        c,
        frame(t, locale, t.nav.settings, settingsPage(t, shown, errors, 'failed', studios)),
        422,
      )
    }
    if (section === 'payment') {
      // The payment part keeps its own settings.
      const result = parsePayment(
        values,
        studios.map(([id]) => id),
      )
      if (!result.ok) return again(result.errors)
      await options.paymentSettings.save(config.tenantId, result.value, options.now())
      return redirect(c, '/admin/settings?saved=1')
    }
    const parse = section === 'general' ? parseGeneral : section === 'rules' ? parseRules : null
    if (!parse) return redirect(c, '/admin/settings')
    const result: FormResult<Partial<AdminSettings>> = parse(values)
    if (!result.ok) return again(result.errors)
    await options.admin.updateSettings(config.tenantId, result.value, options.now())
    return redirect(c, '/admin/settings?saved=1')
  })

  app.get('/calendars', async (c) => {
    const { t, locale, config } = await load()
    const sources = await options.admin.listCalendarSources(config.tenantId)
    const tested = c.req.query('tested')
    const notice =
      tested === 'ok'
        ? html`<p class="notice">${t.calendars.tested(Number(c.req.query('events') ?? 0) || 0)}</p>`
        : tested === 'failed'
          ? html`<p class="notice error">${t.calendars.testFailed}</p>`
          : c.req.query('saved')
            ? html`<p class="notice">${t.saved}</p>`
            : c.req.query('deleted')
              ? html`<p class="notice">${t.calendars.deleted}</p>`
              : c.req.query('missing')
                ? html`<p class="notice error">${t.calendars.notFound}</p>`
                : ''
    return respond(
      c,
      frame(t, locale, t.calendars.title, calendarsPage(t, locale, config, sources, notice)),
    )
  })

  const roleOf = (value: string | undefined): CalendarSourceRole | null =>
    ROLES.find((role) => role === value) ?? null

  app.get('/calendars/new', async (c) => {
    const role = roleOf(c.req.query('role'))
    if (!role) return redirect(c, '/admin/calendars')
    const { t, locale, config } = await load()
    const empty: FormValues = { type: 'ical', semantics: 'busy' }
    return respond(
      c,
      frame(t, locale, t.calendars.formNew, calendarForm(t, config, role, empty, {}, null, null)),
    )
  })

  const save = async (c: Context, stored: AdminCalendarSource | null, role: CalendarSourceRole) => {
    const { t, locale, config } = await load()
    const values = await formValues(c)
    const title = stored ? t.calendars.formEdit : t.calendars.formNew
    const again = (errors: Errors, failure: 'failed' | 'roomTaken') => {
      // The link or ID is not echoed back, not even after a mistake elsewhere in the form.
      const shown = { ...values, externalRef: errors.externalRef ? (values.externalRef ?? '') : '' }
      return respond(
        c,
        frame(t, locale, title, calendarForm(t, config, role, shown, errors, stored, failure)),
        422,
      )
    }
    const result = parseCalendar(values, role, config, stored !== null)
    if (!result.ok) return again(result.errors, 'failed')
    const saved = await options.admin.saveCalendarSource(
      config.tenantId,
      stored?.id ?? null,
      result.value,
    )
    if (!saved.ok) {
      return saved.reason === 'room_taken'
        ? again({}, 'roomTaken')
        : redirect(c, '/admin/calendars?missing=1')
    }
    return redirect(c, '/admin/calendars?saved=1')
  }

  app.post('/calendars/new', async (c) => {
    const role = roleOf(c.req.query('role'))
    if (!role) return redirect(c, '/admin/calendars')
    return save(c, null, role)
  })

  const stored = async (c: Context) => {
    const { config } = await load()
    const sources = await options.admin.listCalendarSources(config.tenantId)
    return sources.find((source) => source.id === c.req.param('id')) ?? null
  }

  app.get('/calendars/:id', async (c) => {
    const source = await stored(c)
    if (!source) return redirect(c, '/admin/calendars?missing=1')
    const { t, locale, config } = await load()
    return respond(
      c,
      frame(
        t,
        locale,
        t.calendars.formEdit,
        calendarForm(t, config, source.role, calendarToForm(source), {}, source, null),
      ),
    )
  })

  app.post('/calendars/:id', async (c) => {
    const source = await stored(c)
    if (!source) return redirect(c, '/admin/calendars?missing=1')
    return save(c, source, source.role)
  })

  app.post('/calendars/:id/delete', async (c) => {
    const { config } = await load()
    const deleted = await options.admin.deleteCalendarSource(config.tenantId, c.req.param('id'))
    return redirect(c, deleted ? '/admin/calendars?deleted=1' : '/admin/calendars?missing=1')
  })

  // Reads the calendar now, so that a new link or sharing can be checked right away.
  app.post('/calendars/:id/test', async (c) => {
    const { config } = await load()
    const source = findSource(config, c.req.param('id'))
    if (!source) return redirect(c, '/admin/calendars?missing=1')
    const now = options.now()
    try {
      const feed = await options.calendar.getFeed(source, { start: now, end: now + 42 * DAY })
      // Only what has just been read counts, not an older state kept after a failure.
      if (feed.ok && feed.fetchedAt !== null && now - feed.fetchedAt < 5 * MINUTE) {
        return redirect(c, `/admin/calendars?tested=ok&events=${feed.events.length}`)
      }
    } catch {
      // reported as failed below; details are in the sync status of the calendar
    }
    return redirect(c, '/admin/calendars?tested=failed')
  })

  return app
}
