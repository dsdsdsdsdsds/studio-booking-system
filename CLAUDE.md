# Studio Booking System

Anfragesystem für Pilates-Einzeltraining an zwei Standorten (Zug, Zürich). Massgeblich für alle
Anforderungen ist das Pflichtenheft: `docs/pflichtenheft.md` (Export des Claude Docs; bei
Abweichungen gilt das Doc). Offene Fragen und getroffene Annahmen: `docs/offene-fragen.md` –
dort nachführen statt raten.

## Kernregeln (Kurzfassung)

- Lean Start: Kunde fragt an, Betreiberin bestätigt manuell und bucht das Studio selbst (PTminder
  in Zug, Kenko in Zürich). Das System **liest** Studio-Kalender nur und schreibt nie hinein.
- Anfragbar an Standort X = (eigene Verfügbarkeit an X − Blockierungen) ∩ (mindestens ein Raum
  eines Studios an X frei) − bestätigte Termine.
- Offene Anfragen blockieren **nicht** (Entscheid 2026-12-07, im Pflichtenheft Abschnitt 5/6
  nachgeführt): Erst die Bestätigung sperrt den Slot, mehrere Anfragen für dieselbe Zeit sind möglich.
  Je Mandant umschaltbar mit `settings.pending_requests_block` (dann hält eine Anfrage bis
  `expires_at`).
- Eigene Verfügbarkeit: je Mandant wählbar (`settings.availability_mode`). `calendars` (Standard)
  = nur die Fenster der «Verfügbar»-Kalender; `unless_blocked` = immer, ausser wenn blockiert
  (die «Verfügbar»-Kalender werden dann nicht gelesen). Ein «Verfügbar»-Kalender ohne
  `location_id` gilt für alle Standorte; «Blockiert»-Kalender gelten immer für alle.
- Raum frei = Öffnungszeiten − Belegungen (Feed-Art `busy`) bzw. die Freigabefenster selbst
  (Feed-Art `free`).
- Reisezeit-Puffer zwischen Standorten (Standard 2 h), kein Auf-/Abbau-Puffer, Vorlauf 24 h,
  Horizont 6 Wochen, Start zur vollen/halben Stunde, Dauer je Angebot.
- Feed älter als 1 h oder nicht erreichbar ⇒ Raum gilt als belegt. Im Zweifel keine Slots.
- Alle Zeiten Europe/Zurich, Sommer-/Winterzeit korrekt.

## Architektur

pnpm-Monorepo, TypeScript strikt, ESM. Interne Pakete werden als TS-Quelle konsumiert
(`exports` → `src/index.ts`), es gibt keinen Build-Schritt für `core`.

- `packages/core` – Verfügbarkeitslogik als **reine Funktionen**: kein Framework, kein I/O, keine
  Uhr (`now` ist Eingabe), keine Abhängigkeiten. ESLint verbietet dort Node-, Hono- und
  Drizzle-Importe.
  - `types.ts` Eingabe-/Ausgabetypen, `intervals.ts` Intervallmengen, `time.ts`
    Zeitzonen/Öffnungszeiten (über `Intl`), `availability.ts` → `computeSlots(input): Slot[]`.
  - Zeitpunkte sind Epoch-Millisekunden (UTC), Intervalle halboffen `[start, end)`.
- `apps/api` – Hono (Node), Zod-Validierung.
  - `src/slots/service.ts` – `getSlots(deps, query)`: lädt Konfiguration und Termine über
    `SlotsRepository`, Kalender über `CalendarProvider`, ruft `computeSlots` auf. Frameworkfrei
    und mit In-Memory-Implementierungen getestet.
  - `src/calendar/` – Kalender lesen (nie schreiben). `provider.ts`: Interface `CalendarProvider`
    (`getFeed(source, range)`) und `CalendarSyncRecorder`.
    - `ical.ts` – iCal-Feeds (`type = ical`, `externalRef` = Feed-URL). Parsen und Serienregeln mit
      **ical.js** (siehe unten); die Umrechnung Wandzeit → Zeitpunkt macht der Core (`zonedToUtc`).
    - `google.ts` + `google-auth.ts` – Google Calendar (`type = google`, `externalRef` =
      Kalender-ID) über `events.list` (`singleEvents=true`, paginiert). Dienstkonto ohne SDK: JWT
      (RS256, `node:crypto`) → Access-Token, Scope `calendar.readonly`.
    - `events.ts` – `selectIntervals`: **eine** Stelle entscheidet für beide Provider, welche
      Termine zählen (abgesagt, «frei», vorläufig, ganztägig, abgelehnt). Vorsichtige Standards,
      je Kalender umstellbar (`calendar_sources.count_*`, `null` = Standard; siehe
      `docs/offene-fragen.md`).
    - `caching.ts` – `CachingCalendarProvider`: verteilt nach `type`, Zwischenspeicher je Quelle
      (Standard 2 min, lädt jeweils jetzt … +43 Tage; der Schlüssel enthält Typ, Link/ID,
      Semantik und Optionen – eine geänderte Quelle wird nie aus altem Stand bedient). Schlägt ein Abruf fehl, bleibt der letzte
      gute Stand mit **ursprünglichem** `fetchedAt` – der Core verwirft ihn nach 1 h. Führt
      `last_synced_at`/`last_sync_error` über `CalendarSyncRecorder` nach.
    - `factory.ts` – `createCalendarProvider`: `live` / `fixture` / sonst «alles unerreichbar».
    - `http.ts` (`FetchLike`, Zeitüberschreitung), `errors.ts` (`CalendarFetchError`),
      `in-memory.ts` (Tests, Dev-Fixture, «Unavailable»).
    - `fetch` und Uhr werden injiziert; Tests laufen gegen `test/calendar/feeds/` und einen
      gefälschten HTTP-Client, nie gegen das Netz.
  - `src/requests/` – Anfragen. `service.ts`: `submitRequest` (Slot wird aus aktuellen Daten neu
    berechnet; nur ein jetzt angebotener Slot ist anfragbar), `confirmRequest`, `declineRequest`,
    `expireRequests`, `remindOfExpiringRequests` (A6: Erinnerung an die Betreiberin
    `settings.expiry_reminder_hours` vor Ablauf, einmal je Frist), `proposeAlternatives` / `acceptAlternative` (1–3 jetzt anfragbare Zeiten;
    Annahme macht die Anfrage für die neue Zeit wieder `requested`, bestätigt also nicht),
    solange Vorschläge offen sind, kann die Betreiberin sie ersetzen (`proposeAlternatives`) oder
    zurückziehen (`declineRequest`),
    `cancelRequest` (Kunde: kostenlos bis `free_cancellation_hours` vorher, danach bleibt der
    Betrag geschuldet; Betreiberin: immer kostenlos). `repository.ts`: `RequestsRepository` mit `ConflictGuard` – die
    Konfliktprüfung (`isFreeOfCommitments` aus dem Core) läuft in derselben Transaktion wie der
    Schreibzugriff, je Mandant serialisiert (Postgres: `pg_advisory_xact_lock`).
    Bestätigen prüft nur eigene bestätigte Termine inkl. Reisezeit, **nicht** erneut die Kalender
    (die Betreiberin hat den Raum dann schon selbst gebucht).
  - `src/mail/` – E-Mails (Pflichtenheft Abschnitt 10), nur Text. `templates.ts`: alle Texte an
    einer Stelle, je Sprache. `delivery.ts`: `deliverMail` arbeitet die
    Tabelle `mail_outbox` ab – eine Zeile entsteht in derselben Transaktion wie der Statuswechsel,
    der Text wird erst beim Versand aus den aktuellen Daten erzeugt (Outbox ohne Personendaten),
    Wiederholung mit wachsenden Pausen, Zustellung «mindestens einmal». `createMailPump` verhindert
    parallele Läufe. `mailer.ts`: `Mailer`-Interface, In-Memory (Tests), `LogMailer` (Entwicklung);
    `smtp.ts`: nodemailer. `ics.ts`: Kalendereintrag der Zusage (über ical.js).
  - `src/alerts/operator-alerts.ts` – Meldungen an die Betreiberin bei Ausfällen, direkt über den
    `Mailer` (nicht über die Outbox): `checkCalendarHealth` (liest alle Kalender, meldet nicht
    lesbare einmal je Ausfall; Merker `calendar_sources.failure_notified_at`), `alertGivenUpMail`
    (aus `DeliveryResult.givenUp`), `alertMissingBill`. Texte in `templates.ts` (`alerts`).
  - `src/payment/` – **Bezahlung, vom Buchungsteil getrennt** (Entscheide 2026-12-07): eigene
    Schnittstelle, eigene Daten. Der Buchungsteil (`requests/`, `mail/`, `slots/`, `alerts/`,
    Seiten `actions`/`customer`) kennt nur die Tür `Payments` in `payments.ts`:
    - Er **meldet** `due` (Termin bestätigt ⇒ Betrag geschuldet) und `waived` (abgesagt, nichts
      geschuldet) und **fragt** `state` (`none` / `via_studio` / `open` / `paid`), `owing` (wessen
      Kontaktdaten wegen offener Zahlung bleiben müssen), `instructions` (Satz und Anhänge der
      Zusage), `operatorDetails`, `canInvoice` / `invoice`, `billingAddress` /
      `setBillingAddress`, `markPaid`, `forget` (Aufbewahrung), `ready`.
    - Beim Buchungsteil bleiben nur der vereinbarte Preis (`requests.amount_rappen`) und seine
      Stornoregel (`cancellation_fee`). **`RequestRecord` trägt nichts mehr über die Bezahlung.**
    - `ledger.ts` – `PaymentLedger`: Ablage der Forderungen (offen/bezahlt, Rechnungsadresse),
      Tabelle `payments` (Postgres: `db/payment-ledger.ts`). Eine Forderung gibt es nur, wenn der
      Kunde der Betreiberin zahlt; kassiert das Studio (`payment_settings.studios_collecting`),
      gibt es keine.
      Bezahltes bleibt bezahlt, auch nach einer Absage (Rückerstattung von Hand).
    - `method.ts` – `PaymentMethod`: die Art zu bezahlen, nur von `payments.ts` angesprochen.
      `qr-bill-method.ts` (`QrBillPayment`, eigene `TEXTS`, Empfänger via `payeeFromSettings`,
      MWST inklusive, sofort fällig, bezahlt ⇒ ohne Zahlteil) und `qr-bill.ts` (**swissqrbill**,
      pdfkit: `paymentReference`, `qrBillData`, `renderQrBill`, `includedVat`).
    - **ESLint verbietet dem Buchungsteil** Importe aus `payment/qr-bill*`, `payment/ledger*`,
      `payment/settings*`, `db/payment-ledger*`, `db/payment-settings*`, `swissqrbill`, `pdfkit`. Zusammengesteckt wird an **einer** Stelle,
      in `index.ts` (`createPayments({ ledger, method })`).
    - Scheitert die Bezahlung beim Versand der Zusage, geht diese trotzdem hinaus
      (`onPaymentFailure` ⇒ Meldung an die Betreiberin).
    - `settings.ts` – `PaymentSettingsStore`: eigene Einstellungen des Bezahlteils (Empfänger
      der QR-Rechnung, MWST, `studiosCollecting` = Studios, die selbst kassieren), Tabelle
      `payment_settings` (Postgres: `db/payment-settings.ts`). Bearbeitet im Abschnitt
      «Bezahlung» der Einstellungsseite (`admin/forms.ts` `parsePayment`); `settings` und
      `studios` tragen nichts mehr zur Bezahlung.
  - `src/i18n/locale.ts` – `Locale` (`en` | `de`), `resolveLocale` (`de-CH` → `de`, unbekannt →
    `en`), `localized` für übersetzbare Daten (`offers.name_i18n`,
    `studios.area_description_i18n`; Basistext ist Rückfall). Die Anfrage speichert die Sprache
    des Kunden (`requests.locale`): seine E-Mails kommen in dieser Sprache; Benachrichtigung und
    Seiten der Betreiberin in `settings.operator_locale`.
  - `src/links/tokens.ts` – HMAC-signierte Links je Anfrage: `v1.…` für die Betreiberin (bis 90
    Tage nach dem Termin), `c1.…` für den Kunden (bis 60 Tage danach). Die Art ist mitsigniert;
    ein Kundenlink öffnet nie die Seite der Betreiberin und umgekehrt.
  - `src/routes/` – dünne HTTP-Schicht. `GET /v1/config` (Standorte, Angebote, Antwortfrist,
    Links zu Datenschutz/AGB aus `settings`; `?locale=`), `GET /v1/slots?locations=zug,zuerich&offer=…&from=…&to=…`,
    `POST /v1/requests` (Zod, Honeypot-Feld `website`, Rate-Limit je Client, Body max. 16 KB),
    `GET /v1/openapi.json` und `GET /llms.txt` (`openapi.ts`, `docs.ts`): von Hand geschriebene
    OpenAPI-3.1-Beschreibung der drei öffentlichen Aufrufe und Kurzanleitung für KI-Assistenten.
    `test/openapi.test.ts` prüft echte Antworten gegen die Schemas (`additionalProperties: false`):
    **neues Feld in einer öffentlichen Antwort ⇒ in `openapi.ts` nachtragen**, sonst rot.
    Der Spamschutz (Feld `website`) wird dort **nie** beschrieben; ein Test stellt das sicher.
    Assistenten melden sich mit `submittedBy: "assistant"` (`requests.submitted_by`, eigene Angabe).
    `GET|POST /a/:token` (`actions.ts`): Seite der Betreiberin zum Bestätigen, Ablehnen,
    Stornieren und «bezahlt» Markieren, `/a/:token/alternatives` zum Vorschlagen anderer Zeiten.
    `GET|POST /r/:token` (`customer.ts`): Seite des Kunden – Vorschlag annehmen, Anfrage
    zurückziehen, Termin absagen; Studio und Adresse erst bei bestätigtem Termin.
    `/admin` (`admin.ts`, nur wenn `createApp` ein `admin` bekommt): Einstellungen der Betreiberin
    – Sprache/Links, Zahlungsempfänger/MWST, Regeln, Kalender (inkl. Sync-Status A8 und «Jetzt
    lesen»). Anmeldung per Link an `OPERATOR_EMAIL` (`l1.…`, 15 min, einmal benutzbar, GET zeigt
    nur einen Knopf), danach Sitzung als signiertes Cookie (`s1.…`, 7 Tage, `HttpOnly`,
    `SameSite=Strict`, Pfad `/admin`). Formulare nur von der eigenen Seite: geprüft wird
    `Sec-Fetch-Site`, `Origin` nur als Rückfall (wegen `no-referrer` senden die Seiten
    `Origin: null`). Validierung in `src/admin/forms.ts`, Speicher `AdminRepository`
    (`src/admin/`, Postgres: `db/admin-repository.ts`). Kalender-Link/-ID wird nie vollständig
    angezeigt oder ins Formular zurückgeschrieben. Darin eingehängt `admin-catalog.ts`: Standorte,
    Studios (inkl. Öffnungszeiten als Text je Wochentag, `parsePeriods`), Räume, Angebote –
    `CatalogRepository` (`src/admin/catalog.ts`, Postgres: `db/catalog-repository.ts`), Formulare
    in `src/admin/catalog-forms.ts`; Entfernen nur über eine Bestätigungsseite, die vor noch
    bevorstehenden bestätigten Terminen warnt. `admin-requests.ts`: Übersicht `/admin/requests`
    (A4) – wartet auf die Betreiberin (nach Frist), wartet auf den Kunden, kommende Termine,
    noch nicht bezahlt; nur lesend, jede Zeile führt auf die Seite der Anfrage
    (`RequestsRepository.listCurrent`); darunter schaltet sie den Termin-Feed ein, erneuert ihn
    oder schaltet ihn aus (`settings.calendar_feed_id`). `admin-booking.ts`: `/admin/book` – die
    Betreiberin bucht selbst im Namen eines Kunden (`bookForCustomer`): Angebot (auch ein nicht
    im Formular buchbares) → freie Zeiten ohne Vorlauf (`searchSlots(…, { operator: true })`) →
    Angaben des Kunden; sofort `confirmed`, nur die Zusage geht hinaus, `submitted_by =
operator`. Wie beim Bestätigen werden beim Speichern die Kalender **nicht** erneut gelesen
    (sie hat den Raum dann schon im Studio gebucht), nur eigene Termine samt Reisezeit.
    Mehrere angekreuzte Zeiten bilden eine **Serie** (`requests/series.ts`): jede Zeit ist eine
    eigene Anfrage (`confirmed`), alle tragen `series_id` = ID der ersten; eine Zusage
    (`series_confirmed_customer`) und **eine Forderung** (unter der ersten Anfrage) über das
    Total, alles oder nichts. Eine Serie wird nie zurückerstattet: rechtzeitig
    (`settings.series_cancellation_days`, Standard 7) oder von der Betreiberin abgesagt ⇒
    nachzuholen (`appointmentsToMakeUp`), zu spät ⇒ verfällt (`cancellation_fee`). Ersatztermin:
    `bookMakeUp` (`series_replacement = true`, nicht nochmals verrechnet), Einstieg
    `/admin/book?series=…` aus Übersicht («Nachzuholen») und Seite der Anfrage. Der Bezahlteil
    erfährt die Serie über `PaymentContext.series` und rechnet mit `billed()` (`payment/method.ts`).
    `GET /feed/:token.ics` (`feed.ts`, nur mit `admin`): bestätigte Termine (30 Tage zurück und
    künftige) als abonnierbarer Kalender, ohne E-Mail/Telefon; der Link (`k1.…`, läuft nicht ab)
    gilt nur, solange er den in den Einstellungen gespeicherten Feed-Namen trägt.
    Gemeinsames Layout in `pages.ts`. **GET ändert nie etwas** (Link-Scanner, Vorschauen); erst der Knopf
    (POST, danach Redirect). Seite mit `no-store`, `no-referrer`, strikter CSP, ohne CORS.
  - `src/db/` – Drizzle-Schema (`schema.ts`), Client, Seed, `DrizzleSlotsRepository`,
    `DrizzleRequestsRepository`, `commitments.ts` (gemeinsame Abfrage der Termine),
    `DrizzleCalendarSyncRepository` (Sync-Status je Kalenderquelle).
    Migrationen in `apps/api/drizzle/` (von `drizzle-kit generate` erzeugt, nie von Hand editieren).
- `packages/widget` – Anfrageformular (Vue 3), später zusätzlich als Web Component (K9).
  - `BookingWidget.vue`: drei Schritte (Angebot/Standort → freie Zeiten je Tag und Ort → Angaben),
    Texte aus `messages.ts` (Prop `locale`, Standard Englisch, zur Laufzeit umschaltbar), mobile first, erbt Schrift und Textfarbe der Seite, Farben über CSS-Variablen
    (`--booking-accent` u. a.), keine feste Höhe. Props: `apiBaseUrl`, `locale`, optional
    `privacyUrl`/`termsUrl` (sonst aus `settings`).
  - `api.ts` (Client für `/v1/config`, `/v1/slots`, `/v1/requests`), `format.ts`, `validation.ts`
    (gleiche Regeln wie die API). Zeiten kommen als Wandzeit von der API: **keine
    Zeitzonenrechnung im Browser**.
  - Tests mit Vitest, happy-dom und `@vue/test-utils`; `pnpm --filter @studio-booking/widget dev`
    startet eine Vorschauseite (`index.html`, `VITE_API_URL`).
- `apps/admin` – noch nicht angelegt (Lean Start: signierte Links in E-Mails).

### Kalender-Anbindung: Entscheide

- **ical.js** (Mozilla/kewisch, MPL-2.0, keine Abhängigkeiten, aktiv gepflegt, TypeScript-Typen)
  für Parsen und `RRULE`-Expansion. Gewählt statt `node-ical` (zieht `rrule` und Zeitzonen-Pakete
  nach, Serien über die Zeitumstellung dort fehleranfällig) und statt `rrule` allein (kein Parser).
  Serien werden auf «floating» Wandzeit expandiert und erst danach mit `Intl` in Zeitpunkte
  umgerechnet; `UNTIL`, `EXDATE` und `RECURRENCE-ID` werden als Zeitpunkte verglichen. So hängt
  nichts von der Qualität der `VTIMEZONE`-Blöcke im Feed ab (nur für Nicht-IANA-Namen wie
  «W. Europe Standard Time» wird der `VTIMEZONE` des Feeds benutzt).
- **Kein Google-SDK:** `fetch` + `node:crypto` genügen für Dienstkonto-Token und `events.list`.
- **Fehlermeldungen und Logs enthalten nie Feed-URL, Kalender-ID oder Schlüssel** (iCal-Links sind
  Geheimnisse). `CalendarFetchError`-Texte entsprechend knapp halten.
- Ein nicht lesbarer oder nicht parsbarer Feed ist ein Fehler (Exception), nie eine leere Liste.
- Umgebungsvariablen: `CALENDAR_PROVIDER` (`live` | `fixture` | sonst sicher),
  `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`,
  `CALENDAR_CACHE_TTL_SECONDS`, `CALENDAR_FETCH_TIMEOUT_MS`, für das Rate-Limit hinter einem
  Proxy `CLIENT_IP_HEADER`; E-Mail: `MAIL_TRANSPORT` (`smtp` | sonst nur Log), `SMTP_URL`,
  `MAIL_FROM`, `OPERATOR_EMAIL`, `PUBLIC_API_URL`, `LINK_SIGNING_SECRET`, `BOOKING_PAGE_URL` – mit
  `smtp` startet die API ohne die ersten fünf nicht (siehe `apps/api/.env.example`).

## Datenmodell

Postgres mit Drizzle. **Jede Tabelle hat `tenant_id`**, jede Abfrage filtert danach (vorerst ein
Mandant, `TENANT_SLUG`). Tabellen: `tenants`, `settings` (Verfügbarkeitsregeln, eine Zeile je
Mandant), `locations`, `studios` (Öffnungszeiten als JSON), `rooms`, `offers`,
`calendar_sources` (Rolle `room` / `own_availability` / `own_blocked`, Typ `google` / `ical`,
Semantik `busy` / `free`), `requests` (mit vereinbartem Preis, ohne Zahlungsstatus; Serien über
`series_id`), `request_proposals`
(vorgeschlagene Alternativen), `request_events` (Statusprotokoll), `mail_outbox` (zu versendende E-Mails, ohne Personendaten), `payments` (Forderungen des
Bezahlteils: offen/bezahlt, Rechnungsadresse) und `payment_settings` (Empfänger, MWST, selbst
kassierende Studios) – beide gehören nicht zum Buchungsteil.

Statusmodell der Anfrage (Code ↔ Pflichtenheft): `requested` angefragt, `confirmed` bestätigt,
`declined` abgelehnt, `alternative_proposed` Alternative vorgeschlagen, `expired` abgelaufen
(24 h), `cancelled` storniert. `confirmed` blockiert den Slot; `requested` nur mit `settings.pending_requests_block`
(dann bis `expires_at`).

## Befehle

```sh
pnpm install
pnpm dev            # API mit Watch (apps/api, lädt apps/api/.env)
pnpm lint           # ESLint (flat config)
pnpm format         # Prettier
pnpm typecheck      # tsc / vue-tsc in allen Paketen
pnpm test           # Vitest in allen Paketen
pnpm db:generate    # Migration aus dem Schema erzeugen
pnpm db:migrate     # Migrationen anwenden
pnpm db:seed        # Zug/Zürich, Studios, Räume, Angebote (idempotent)
```

Einzelnes Paket: `pnpm --filter @studio-booking/core test`. Vor jedem Abschluss müssen
`pnpm lint`, `pnpm typecheck` und `pnpm test` grün sein.

## Konventionen

- Code, Bezeichner, Kommentare und Commit-Nachrichten auf Englisch; Dokumentation (dieses Dokument,
  README, `docs/`) auf Deutsch.
- **Mehrsprachig, Englisch ist Standard**, Deutsch die erste Erweiterung (Entscheid 2026-12-07).
  Kein sichtbarer Text steht fest im Code ausserhalb der Wörterbücher: Formular
  `packages/widget/src/messages.ts`, E-Mails `apps/api/src/mail/templates.ts` (`TEXTS`), Seiten der
  Betreiberin `apps/api/src/routes/actions.ts`, des Kunden `routes/customer.ts`, der
  Einstellungen `routes/admin.ts`, `routes/admin-catalog.ts`, `routes/admin-requests.ts` und
  `routes/admin-booking.ts`
  sowie des Bezahlteils `payment/payments.ts` und `payment/qr-bill-method.ts` (je `TEXTS`).
  Neue Sprache = Eintrag in diesen zehn
  plus `LOCALES` (API: `src/i18n/locale.ts`, Enum `locale` im Schema). Deutsch: Du-Form,
  Schweizer Schreibweise («ss» statt «ß»). Jeder neue Text braucht beide Sprachen.
- Prettier: keine Semikolons, einfache Anführungszeichen, 100 Zeichen. ESLint flat config.
  Husky + lint-staged formatieren beim Commit.
- Geld in Rappen (Integer), Zeitpunkte als `timestamptz` bzw. Epoch-ms, nie lokale Zeit speichern.
- Zeitlogik gehört in `packages/core` und wird dort getestet; `Date.now()` nur an den Rändern
  (`apps/api/src/index.ts`), sonst wird die Uhr injiziert.
- Neue Verfügbarkeitsregel ⇒ zuerst Test in `packages/core/test`, inklusive Zeitumstellung, wenn
  Uhrzeiten betroffen sind.
- Sicherheitsprinzip: Bei fehlenden oder veralteten Daten Slots ausblenden, nie anzeigen.
- Öffentliche Antworten enthalten nie die Studio-Adresse (K8).

## Stand

Dritte Session (2026-12-07): Kalender-Anbindung gebaut, **ohne echte Zugangsdaten** – alles ist
gegen Beispiel-Feeds im Repo und einen gefälschten HTTP-Client getestet, noch nie gegen echte
Kalender.

- iCal-Provider, Google-Calendar-Provider (Dienstkonto, nur lesend), `CachingCalendarProvider`
  und `CALENDAR_PROVIDER=live` stehen (Details oben unter «Architektur»). Fehlen bei `live` die
  Google-Zugangsdaten, startet die API mit Warnung; Google-Quellen gelten als unerreichbar.
- `CalendarSource` trägt neu `tenantId` (für Cache-Schlüssel und Sync-Status).
- Core: `isValidTimeZone` ergänzt (mit Test); fachlich neu nur der Verfügbarkeitsmodus (unten).
- Nach Rückmeldung der Betreiberin (gleicher Tag): Verfügbarkeitsmodus `unless_blocked` im Core
  (mit Tests inkl. Zeitumstellung), Spalte `settings.availability_mode` (Migration
  `0001_closed_frank_castle.sql`), «Verfügbar»-Kalender ohne Standort gelten für alle Standorte.
  Offene Anfragen blockieren nicht mehr (`settings.pending_requests_block`, Standard `false`,
  Migration `0002_little_strong_guy.sql`).
- Optionen je Kalender: `count_tentative`, `count_all_day`, `count_free_marked`, `count_declined`
  (Migration `0003_fast_nebula.sql`). Google liefert dafür neu den Antwortstatus der Teilnehmer
  (ohne Namen). Alle vier Migrationen gegen lokales Postgres angewendet (bestehende und leere DB).
  Umschalten vorerst nur direkt in der DB. Gegen lokales Postgres geprüft.
- «Anfrage absenden»: `POST /v1/requests`, Speichern mit Statusprotokoll, Bestätigen/Ablehnen/
  Ablaufen als Service-Funktionen (Details oben). Keine Schemaänderung. Öffentliche Antwort ohne
  Studio, Adresse und interne IDs. Ablauf-Prüfung alle 5 min in `index.ts`. Das Postgres-Repository
  hat keine automatischen Tests; von Hand gegen lokales Postgres geprüft, inkl. gleichzeitiger
  Anfragen und gleichzeitiger Bestätigungen (nur eine gewinnt).
- Aufbewahrung (Frage 23): `applyRetention` entfernt 60 Tage nach dem Termin E-Mail, Telefon und
  Nachricht (Name bleibt als Chronik; Kontaktdaten bleiben, solange `payment_status = open`),
  bei abgelehnten/abgelaufenen/stornierten Anfragen alle Personendaten. `requests.customer_*`
  sind dafür nullable, `personal_data_removed_at` markiert Erledigtes (Migration
  `0004_vengeful_omega_flight.sql`). «Bezahlt» markiert die Betreiberin auf ihrer Link-Seite.
- E-Mails und signierte Links (Details oben): Eingangsbestätigung, Benachrichtigung an die
  Betreiberin, Zusage (mit Adresse und .ics), Absage, «verfallen». Tabelle `mail_outbox`
  (Migration `0005_cloudy_shocker.sql`). Geprüft von Hand: echter SMTP-Versand an einen lokalen
  Test-Server, Link aus der E-Mail, Bestätigen, «bezahlt». **Nie gegen einen echten Mail-Anbieter
  getestet.** Ohne `MAIL_TRANSPORT=smtp` werden E-Mails nur ins Log geschrieben (mit Personendaten
  – nur für die Entwicklung).
- Formular im Widget gebaut (Details oben) und in einem echten mobilen Browser (Playwright) gegen
  API und lokales Postgres durchgespielt, inkl. Absenden. E-Mail-Texte auf Du umgestellt.
  `docker-compose.yml` hat neu einen lokalen Test-Posteingang (Mailpit, Port 8025) – hier **nicht
  gestartet** (kein Docker-Daemon), der SMTP-Versand selbst ist geprüft.
- Mehrsprachigkeit (Englisch Standard, Deutsch) in Formular, E-Mails und Seiten der Betreiberin;
  Links zu Datenschutz/AGB als Einstellung (`settings.privacy_url`, `terms_url`), Migration
  `0006_reflective_giant_girl.sql`. Der Seed setzt für diesen Mandanten `operator_locale = de`
  und eine Platzhalter-Übersetzung «Private session». In beiden Sprachen im Browser durchgespielt
  inkl. E-Mails. Einstellungen und Übersetzungen sind vorerst nur in der DB änderbar.
- OpenAPI-Beschreibung und `llms.txt` für Programme und KI-Assistenten; `429` trägt neu
  `Retry-After`. Nicht mit einem echten Assistenten ausprobiert.
  Herkunft der Anfrage (`submitted_by`, Migration `0007_peaceful_wolf_cub.sql`) wird der
  Betreiberin angezeigt.
- «Alternative vorschlagen» und Storno (Details oben; Migration `0008_free_miek.sql`: Tabelle
  `request_proposals`, `requests.cancelled_by`/`cancellation_fee`,
  `settings.free_cancellation_hours`). Der ganze Ablauf – vorschlagen, annehmen, bestätigen,
  absagen – lief von Hand über HTTP gegen lokales Postgres inkl. E-Mails. Geld fliesst nie
  automatisch: geschuldete Beträge und Rückerstattungen werden nur angezeigt.
- QR-Rechnung in der Zusage (Details oben; Migrationen `0009_icy_puma.sql`: `settings.payee_*`,
  `0010_regular_red_ghost.sql`: MWST-Nummer und -Satz, `0011_colorful_mantis.sql`: Adresse des
  Kunden für die Rechnung und E-Mail `invoice_customer`).
  Der Seed setzt keinen Empfänger, ohne ihn bleibt der Satz «Zahlungsinformationen separat».
  Geprüft von Hand: PDF in beiden Sprachen angesehen, QR-Code zurückgelesen (normale IBAN und
  QR-IBAN, Beispielkonten aus der SIX-Dokumentation), Empfänger aus lokalem Postgres geladen,
  PDF-Anhang über SMTP verschickt. **Nie mit einer Banking-App gescannt.** Die Seite der
  Betreiberin zeigt die Zahlungsreferenz.
- Erinnerung vor Ablauf (A6) gebaut (Migration `0012_brainy_mimic.sql`), Abfrage gegen lokales
  Postgres geprüft; läuft mit der Ablauf-Prüfung alle 5 min.
- Oberfläche für Einstellungen unter `/admin` (Details oben, keine Schemaänderung). Im mobilen
  Browser (Playwright) gegen API und lokales Postgres durchgespielt: Anmelden per Link aus dem
  Log, Speichern mit Fehlermeldung und Korrektur, Kalender ändern, «Jetzt lesen» gegen einen
  lokalen Feed (erfolgreich und gescheitert), Abmelden. Das Postgres-`AdminRepository` hat keine
  automatischen Tests. Seither ergänzt: Studios, Räume, Angebote und Standorte (ebenfalls im
  Browser gegen lokales Postgres durchgespielt; `DrizzleCatalogRepository` ohne automatische
  Tests).
- Meldungen bei Ausfällen (Details oben, Migration `0013_bitter_reptil.sql`); Kalender-Prüfung
  alle 5 min, nur mit `CALENDAR_PROVIDER=live`. Gegen lokales Postgres geprüft (melden, nicht
  doppelt melden, Erholung). Fällt der Versand ganz aus, kommt auch keine Meldung an.
- Bezahlung hinter die Schnittstelle `PaymentMethod` gelegt (keine Verhaltensänderung, keine
  Schemaänderung; `TenantConfig.payee` entfällt). `test/payment-seam.test.ts` fährt den
  Buchungsteil mit einer zweiten, erfundenen Methode (Zahlungslink) und ganz ohne Methode. Ganzer
  Ablauf danach nochmals über HTTP, SMTP und lokales Postgres geprüft (Zusage mit QR-Rechnung,
  Referenz auf der Seite der Betreiberin, Rechnung mit Adresse).
- Daten der Bezahlung aus den Anfragen herausgelöst: Tabelle `payments` (Migrationen
  `0014_high_ronan.sql` Tabelle, `0015_copy_payment_claims.sql` **eigene SQL-Migration**, die
  bestehende Zahlungsstände kopiert, `0016_lethal_mephisto.sql` entfernt `requests.payment_*`
  und `billing_*`). Gegen die bestehende lokale DB (Stände korrekt übernommen) und eine leere DB
  angewendet; ganzer Ablauf über HTTP, SMTP und Postgres nochmals geprüft (Zusage mit Rechnung,
  Rechnung mit Adresse, «bezahlt», Storno mit Rückerstattungshinweis). Kleine Änderung: Wird
  eine zu spät abgesagte Anfrage erst lange nachher bezahlt, zählt die Löschfrist ab der Absage,
  nicht mehr ab der Zahlung.
- Einstellungen der Bezahlung in eigene Ablage verschoben (Migrationen
  `0017_silky_morgan_stark.sql` Tabelle `payment_settings`, `0018_copy_payment_settings.sql`
  **eigene SQL-Migration** zum Übernehmen, `0019_fuzzy_mindworm.sql` entfernt
  `settings.payee_*`/`vat_*` und `studios.payment_route`). «Wer kassiert» wird neu im Abschnitt
  «Bezahlung» der Einstellungen angekreuzt, nicht mehr im Formular des Studios. Gegen die
  bestehende lokale DB (Werte übernommen) und eine leere DB angewendet, Abschnitt im Browser
  gegen Postgres gespeichert und wieder gelesen.
- Übersicht der Anfragen (A4) und Warnung vor dem Entfernen eines Studios/Raums mit
  bevorstehenden Terminen gebaut; Übersicht im mobilen Browser gegen lokales Postgres angesehen.
- «Für einen Kunden buchen» und Termin-Feed gebaut (Details oben; Migration
  `0020_nervous_vulture.sql`: `submitter` um `operator` erweitert, `settings.calendar_feed_id`).
  Gegen die bestehende lokale DB und eine leere DB angewendet; im mobilen Browser gegen lokales
  Postgres durchgespielt (Zeit wählen, Fehlermeldung, buchen, Zusage verschickt, Feed erstellen,
  abrufen, erneuern, ausschalten). **Feed nie in einer echten Kalender-App abonniert.**
- Serien gebaut (Details oben; Migration `0021_salty_tusk.sql`: `requests.series_id`,
  `series_replacement`, `settings.series_cancellation_days`, E-Mail `series_confirmed_customer`).
  Gegen die bestehende lokale DB und eine leere DB angewendet; im mobilen Browser gegen lokales
  Postgres durchgespielt (drei Wochen ankreuzen, buchen, Zusage und Rechnung über das Total,
  absagen, «Nachzuholen», Ersatztermin). Rechnung mit 12 und 30 Terminen als PDF angesehen
  (30 Termine: Zahlteil auf Seite 2). Die Hinweise beim direkten Buchen stehen auf der Seite.
- `.ddev/config.yaml` für die lokale Entwicklung mit ddev angelegt – **nie gestartet** (hier kein
  Docker); `docker-compose.yml` bleibt, bis ddev einmal erfolgreich lief.
- Konzept «Erweiterung für Agenten» (mehrere akzeptable Termine, Idempotenz-Schlüssel,
  Status-Abfrage, Abgleich-Endpunkt) steht in `docs/offene-fragen.md` unter Frage 30 –
  **nichts davon gebaut**, die Entscheide der Betreiberin stehen aus.
- Noch nicht gebaut: TWINT-/Payrexx-Link, Einbau in die
  Nuxt-Webseite (dort noch nie ausprobiert).
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm format:check` grün (core 72 Tests, api 437, widget 30).
- Von Hand geprüft gegen lokales Postgres 16 und einen lokalen Feed-Server: `live` liefert Slots
  aus iCal-Feeds (Serie, Belegung), `last_synced_at`/`last_sync_error` werden nachgeführt, ein
  ausgefallener Feed wird mit dem letzten guten Stand weiter bedient.
- Der Seed legt ohne Schalter keine Kalenderquellen an. Nur für die lokale Entwicklung legt
  `SEED_DEV_CALENDARS=true` Platzhalter-Quellen an (`db/seed-dev-calendars.ts`, parallele Session
  vom 2026-12-07); sie ergeben nur mit `CALENDAR_PROVIDER=fixture` Slots, mit `live` sind sie
  unerreichbar (`external_ref = dev-fixture` ist weder Feed-URL noch Kalender-ID).
- Stand der zweiten Session unverändert gültig: Migration `0000_wooden_baron_zemo.sql`,
  Seed idempotent, `vite build` des Widgets läuft; `docker compose up` nie geprüft.
- Schemaänderungen: `schema.ts` anpassen, `pnpm db:generate`, neue Migration einchecken.

Nächste Schritte: Test gegen echte Kalender (braucht Dienstkonto, Kalender-IDs, iCal-Links, siehe
README «Kalender anbinden»), Kalenderquellen in `/admin` erfassen, Test mit echtem
Mail-Anbieter, Zahlungsempfänger erfassen und QR-Rechnung mit einer Banking-App scannen, Widget
in die Nuxt-Webseite einbauen, Deployment. Offene Fragen siehe `docs/offene-fragen.md` (neu:
13–38). Das Pflichtenheft ist auf dem Stand der Entscheide vom 2026-12-07 (Doc-Revision 168,
Abschnitt 16 listet sie); neue Entscheide dort **und** im Export `docs/pflichtenheft.md` nachführen.
