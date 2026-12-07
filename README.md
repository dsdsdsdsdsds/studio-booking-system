# Studio Booking System

Anfragesystem für Pilates-Einzeltraining an mehreren Standorten (Zug, Zürich): Kunden sehen nur
Zeiten, in denen die Trainerin verfügbar und mindestens ein Studioraum am Standort frei ist.
Lean Start mit manueller Bestätigung; Studio-Kalender werden nur gelesen.

- Anforderungen: [docs/pflichtenheft.md](docs/pflichtenheft.md) (Export; massgeblich ist das Claude Doc)
- Offene Fragen und Annahmen: [docs/offene-fragen.md](docs/offene-fragen.md)
- Architektur und Konventionen: [CLAUDE.md](CLAUDE.md)

## Aufbau

| Pfad              | Inhalt                                                              |
| ----------------- | ------------------------------------------------------------------- |
| `packages/core`   | Verfügbarkeitslogik als reine Funktionen (kein Framework, kein I/O) |
| `apps/api`        | Hono-Server, Drizzle-Schema (Postgres), `GET /v1/slots`             |
| `packages/widget` | Anfrageformular (Vue): Angebot, freie Zeiten, Angaben, Absenden     |

## Lokal starten

Zwei Wege: mit **ddev** (wie die Webseite; empfohlen, sobald einmal erfolgreich gestartet) oder
direkt mit Node und `docker compose`.

### Mit ddev (z. B. auf OrbStack)

**Noch nie gestartet** – die Konfiguration `.ddev/config.yaml` ist ohne Docker entstanden. Den
ersten Start bitte ausprobieren und Abweichungen melden; bis dahin bleibt `docker-compose.yml`
als zweiter Weg im Repo.

```sh
ddev start                           # Postgres 16, Mailpit, Migrationen, Seed, API
ddev launch                          # https://studio-booking.ddev.site
ddev launch -m                       # Test-Posteingang (Mailpit): alle E-Mails landen dort
# Formular, wie es ein Kunde sieht:    https://studio-booking.ddev.site:5173
ddev logs -f                         # Ausgabe der API
```

Datenbank, Mailpit und alle nötigen Umgebungsvariablen sind in `.ddev/config.yaml` gesetzt
(Platzhalter-Kalender, kein echter Versand). `ddev start` wendet bei jedem Start neue Migrationen an und
führt den Seed aus (beides tut nichts, wenn nichts zu tun ist). Einzelne Befehle: `ddev pnpm test`
(eigener Befehl in `.ddev/commands/web/pnpm`; ddev selbst kennt nur `ddev npm`) oder immer
`ddev exec pnpm …`. Eine `apps/api/.env` braucht es dafür nicht.
Einstellungen: `https://studio-booking.ddev.site/admin`, der Anmelde-Link kommt im
Test-Posteingang an.

### Direkt mit Node und Docker

Voraussetzungen: Node 22, pnpm 10, Docker (für Postgres).

```sh
pnpm install
docker compose up -d                 # Postgres auf localhost:5432
cp apps/api/.env.example apps/api/.env
pnpm db:migrate                      # wendet die Migrationen aus apps/api/drizzle an
pnpm db:seed                         # Zug (Mojo, 2 Räume), Zürich (xoxo, 1 Raum), 2 Angebote
pnpm dev                             # API auf http://localhost:3000
```

```sh
curl 'http://localhost:3000/v1/slots?locations=zug,zuerich&offer=einzelstunde'
```

Eine Anfrage absenden (`start` genau so, wie ihn `/v1/slots` liefert):

```sh
curl -X POST http://localhost:3000/v1/requests -H 'content-type: application/json' -d '{
  "location": "zug", "offer": "einzelstunde", "start": "2026-12-09T09:00:00.000Z",
  "name": "Anna Muster", "email": "anna@example.org", "phone": "+41 79 000 00 00",
  "message": "optional", "consent": true
}'
```

Antworten: `201` mit Anfragenummer und Antwortfrist, `200` bei doppeltem Absenden derselben
Anfrage, `400` bei ungültigen Angaben (mit `field`), `404` bei unbekanntem Angebot oder Standort,
`409` wenn die Zeit nicht (mehr) anfragbar ist, `429` bei zu vielen Versuchen. Das Formular muss ein
verstecktes Feld `website` leer mitsenden (Spamschutz).

Für die lokale Entwicklung legt der Seed mit `SEED_DEV_CALENDARS=true` (in `.env.example`
gesetzt) Platzhalter-Kalenderquellen an, und `CALENDAR_PROVIDER=fixture` liefert dazu erfundene
Daten (täglich 08:00–18:00 verfügbar, Räume frei). Ohne den Schalter gibt es keine Kalenderquellen
und damit keine Slots (fehlende Daten gelten als «belegt»). In Produktion `SEED_DEV_CALENDARS`
nicht setzen und `CALENDAR_PROVIDER=live` verwenden (nächster Abschnitt).

## Kalender anbinden

Das System liest Kalender nur, es schreibt nie hinein. Unterstützt sind Google-Kalender (über ein
Dienstkonto) und iCal-Links. Die Anbindung ist gebaut und mit Beispiel-Feeds getestet, aber noch
nicht gegen echte Kalender geprüft. Dafür braucht es von der Betreiberin:

1. **Google-Dienstkonto anlegen** (einmalig): in der Google Cloud Console ein Projekt erstellen,
   die «Google Calendar API» aktivieren, ein Dienstkonto anlegen (keine Rollen nötig) und dafür
   einen JSON-Schlüssel erzeugen. Aus der JSON-Datei werden `client_email` und `private_key`
   gebraucht. Die Datei auf sicherem Weg übergeben – nicht per E-Mail, nie ins Repository.
2. **Kalender für das Dienstkonto freigeben:** jeden Google-Kalender, den das System lesen soll,
   in den Kalender-Einstellungen unter «Für bestimmte Personen freigeben» mit der Adresse des
   Dienstkontos (`…@….iam.gserviceaccount.com`) teilen, Berechtigung «Alle Termindetails
   ansehen». Das betrifft:
   - den eigenen Kalender «Verfügbar» je Standort (Zug, Zürich),
   - den eigenen Kalender «Blockiert»,
   - je Raum den Kalender, in den das Studio synchronisiert (PTminder in Zug, Kenko in Zürich).
     Gehört dieser Kalender dem Studio, muss das Studio ihn mit der Dienstkonto-Adresse teilen
     (oder der Betreiberin das Recht «Freigabe verwalten» geben).
3. **Kalender-IDs liefern:** je Kalender die «Kalender-ID» aus den Einstellungen («Kalender
   integrieren»), mit Angabe, wozu er gehört (Standort bzw. Studio und Raum).
4. **iCal-Links der Studios liefern**, falls ein Studio statt eines Google-Kalenders einen
   abonnierbaren Link anbietet (geheime Adresse im iCal-Format, `https://…` oder `webcal://…`),
   wieder mit Studio und Raum. iCal-Links sind Geheimnisse und gehören nur in die Datenbank.
5. **Je Raum bestätigen:** Bedeuten die Termine «belegt» oder «Freigabefenster»? Und die echten
   Öffnungszeiten der Studios (offene Fragen 1 und 5).

Einrichten (durch die Entwicklung):

- `apps/api/.env`: `CALENDAR_PROVIDER=live`, `GOOGLE_SERVICE_ACCOUNT_EMAIL` und
  `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` (Schlüssel einzeilig mit `\n`, in Anführungszeichen). Ohne
  diese beiden Werte startet die API trotzdem; Google-Kalender gelten dann als nicht erreichbar.
- Je Kalender eine Zeile in `calendar_sources` (Rolle `room` / `own_availability` /
  `own_blocked`, Typ `google` / `ical`, `external_ref` = Kalender-ID bzw. iCal-Link, Semantik).
  Eine Oberfläche dafür gibt es noch nicht.
- Kontrolle: `last_synced_at` und `last_sync_error` in `calendar_sources` zeigen je Quelle den
  letzten erfolgreichen Abruf bzw. den letzten Fehler; dieselben Fehler stehen im Log der API.

Eigene Kalender: Es können mehrere eingespeist werden; je Kalender ist festgelegt, ob seine
Einträge freigeben (`own_availability`) oder blockieren (`own_blocked`). Ein freigebender Kalender
ohne Standort gilt für alle Standorte. Mit `settings.availability_mode = unless_blocked` braucht es
gar keinen freigebenden Kalender: Dann ist jede Zeit anfragbar, in der ein Raum frei und nichts
blockiert ist (Standard ist `calendars`; Umschalten vorerst direkt in der Datenbank).

Verhalten: Kalender werden bei einer Slot-Abfrage geladen und 2 Minuten zwischengespeichert
(`CALENDAR_CACHE_TTL_SECONDS`). Fällt ein Kalender aus, gilt der letzte gelesene Stand noch
höchstens 1 Stunde; danach zählt der Raum als belegt bzw. die Verfügbarkeit als nicht vorhanden.
Welche Termine wie zählen (ganztägig, «frei», vorläufig, abgesagt), steht unter den Annahmen in
[docs/offene-fragen.md](docs/offene-fragen.md).

## Formular lokal ausprobieren

```sh
pnpm dev                                        # API auf http://localhost:3000
pnpm --filter @studio-booking/widget dev        # Vorschau auf http://localhost:5173
```

In `apps/api/.env` muss `CORS_ORIGINS=http://localhost:5173` stehen. Die Vorschauseite steht für
die Webseite, in die das Formular später eingebaut wird. Mit `SEED_DEV_CALENDARS=true` und
`CALENDAR_PROVIDER=fixture` zeigt es erfundene freie Zeiten.

**E-Mails lokal ansehen, ohne Mail-Anbieter:** `docker compose up -d mail` startet einen
Test-Posteingang. Die sechs auskommentierten Zeilen am Ende des E-Mail-Blocks in
`apps/api/.env.example` in die `.env` übernehmen, API neu starten, Anfrage im Formular absenden
und die E-Mails unter http://localhost:8025 lesen – samt Link zum Bestätigen. Es verlässt nichts
den Rechner.

## Schnittstelle für Programme und KI-Assistenten

- `GET /v1/openapi.json` – maschinenlesbare Beschreibung (OpenAPI 3.1) der drei öffentlichen
  Aufrufe: Angebote und Standorte, freie Zeiten, Anfrage senden.
- `GET /llms.txt` – dasselbe als kurze Anleitung in Klartext, mit den Regeln für Assistenten, die
  im Auftrag eines Kunden anfragen (echte Kontaktdaten, Einwilligung nur mit Zustimmung der
  Person, sich mit `submittedBy: "assistant"` zu erkennen geben, bei `429` die Zeit aus
  `Retry-After` abwarten).

Wie der Spamschutz funktioniert, steht bewusst in keiner der beiden Beschreibungen.

Die Seiten der Betreiberin sind darin bewusst nicht beschrieben.

## Sprachen

Formular, E-Mails und die Seiten der Betreiberin gibt es auf Englisch (Standard) und Deutsch.

- **Formular:** Die einbettende Seite gibt die Sprache vor (`locale="de"`, auch `de-CH`); ohne
  Angabe oder bei unbekannter Sprache gilt Englisch. In der Vorschau: `?lang=de`.
- **E-Mails an Kunden** kommen in der Sprache, in der das Formular ausgefüllt wurde.
- **Benachrichtigung und Seiten der Betreiberin:** `settings.operator_locale` (Seed: `de`).
- **Übersetzbare Inhalte:** Namen der Angebote (`offers.name_i18n`) und Lagebeschreibungen
  (`studios.area_description_i18n`), z. B. `{"en": "Private session"}`. Fehlt eine Übersetzung,
  erscheint der Grundtext.
- **Links zu Datenschutz und AGB:** `settings.privacy_url` und `settings.terms_url`.

Diese Werte lassen sich vorerst nur direkt in der Datenbank setzen.

## E-Mails einrichten

Jeder Statuswechsel löst eine E-Mail aus: Eingangsbestätigung an den Kunden und Benachrichtigung
an die Betreiberin, später Zusage (mit Studio-Adresse und Kalendereintrag), Absage oder «verfallen».
Die Benachrichtigung enthält Links zum Bestätigen und Ablehnen; sie führen auf eine Seite dieser
API, auf der die Betreiberin ohne Login per Knopf entscheidet und später «bezahlt» markiert.

Für den echten Versand braucht es von der Betreiberin:

1. **SMTP-Zugang** eines E-Mail-Anbieters (Server, Port, Benutzer, Passwort) – praktisch jeder
   Anbieter stellt das bereit. Auf sicherem Weg übergeben, nie ins Repository.
2. **Absenderadresse** für alle E-Mails (z. B. `termine@…`); sie muss beim Anbieter als Absender
   erlaubt sein (SPF/DKIM der Domain), sonst landen die E-Mails im Spam.
3. **Eigene Adresse**, an die neue Anfragen gemeldet werden. Antworten der Kunden gehen dorthin.
4. Optional die **Adresse der Seite mit dem Formular** (für «neue Anfrage stellen» in Absagen).

Einrichten in `apps/api/.env`: `MAIL_TRANSPORT=smtp`, `SMTP_URL`, `MAIL_FROM`, `OPERATOR_EMAIL`,
`PUBLIC_API_URL` (öffentliche Adresse dieser API, für die Links) und `LINK_SIGNING_SECRET`
(`openssl rand -hex 32`). Fehlt einer dieser Werte, startet die API nicht. Ohne
`MAIL_TRANSPORT=smtp` werden E-Mails nur in die Konsole geschrieben – nur für die Entwicklung.

Bleibt eine Anfrage unbeantwortet, erhält die Betreiberin 4 Stunden vor Ablauf eine Erinnerung
(`settings.expiry_reminder_hours`, 0 = aus).

Auch der Kunde erhält einen Link (in Eingangsbestätigung, Vorschlag und Zusage): Darüber nimmt er
einen Vorschlag an, zieht die Anfrage zurück oder sagt den Termin ab – kostenlos bis 24 Stunden
vorher (`settings.free_cancellation_hours`), danach bleibt der Betrag geschuldet.

### Bezahlung: getrennt vom Buchungsteil

Der Buchungsteil spricht nur mit der Schnittstelle `Payments`
(`apps/api/src/payment/payments.ts`): Er meldet «Termin bestätigt» und «abgesagt» und fragt, was
in die Zusage gehört und ob noch etwas offen ist. Der Bezahlteil führt selbst, was geschuldet und
bezahlt ist (Tabelle `payments`), getrennt von den Anfragen. Welche Bezahllösung dahinter steht
(`PaymentMethod`), wird an einer Stelle gewählt (`apps/api/src/index.ts`); heute ist es die
QR-Rechnung. Eine andere Lösung (z. B. ein Zahlungslink) ist eine weitere Umsetzung, ohne
Änderung an Anfragen, E-Mails und Seiten.

### QR-Rechnung in der Zusage

Wird direkt an die Betreiberin bezahlt, hängt die Zusage eine QR-Rechnung als PDF an: Betrag des
Angebots, Referenz aus der Anfragenummer (erscheint auch auf der Seite der Betreiberin, zum
Abgleich im E-Banking). Dafür braucht es den Zahlungsempfänger in den Einstellungen des Mandanten
– vorerst direkt in der Datenbank, mit den echten Angaben und **nie im Repository**:

```sql
update settings set
  payee_name = '…', payee_iban = 'CH.. …',           -- IBAN oder QR-IBAN (CH/LI)
  payee_street = '…', payee_building_number = '…',
  payee_postal_code = '…', payee_city = '…',         -- payee_country: Standard 'CH'
  vat_number = 'CHE-….….… MWST',                     -- nur wenn MWST-pflichtig
  vat_rate_basis_points = 810;                       -- 810 = 8.1 %, in den Preisen enthalten
```

Mit MWST-Nummer und Satz weist die Rechnung die enthaltene Steuer aus. Sie ist sofort fällig.
Braucht der Kunde eine Rechnung mit seiner Adresse (z. B. für die Krankenkasse), trägt er sie auf
seiner Seite ein (Link aus der Zusage) und erhält die Rechnung nochmals; das Formular fragt keine
Adresse ab.

Ohne Name, IBAN, PLZ und Ort – oder mit einer ungültigen IBAN – geht die Zusage ohne Rechnung
hinaus und kündigt die Zahlungsinformationen «separat» an (bei ungültiger IBAN mit Warnung im
Log). Vor dem Start einmal eine Rechnung mit der eigenen Banking-App scannen.

Die Texte stehen in `apps/api/src/mail/templates.ts`. Wer den Link aus der Benachrichtigung hat,
kann die Anfrage bearbeiten: diese E-Mail also nicht weiterleiten.

## Einstellungen (Oberfläche)

Unter `/admin` (z. B. `http://localhost:3000/admin`) stellt die Betreiberin ohne Datenbankzugriff
ein: Sprache, Links zu AGB und Datenschutz, Zahlungsempfänger und MWST der QR-Rechnung, Regeln
(Vorlauf, Reisezeit, Fristen) und die Kalender samt Stand der letzten Abfrage und «Jetzt lesen».

Anmeldung ohne Passwort: «Anmeldelink senden» schickt einen Link an `OPERATOR_EMAIL` (15 Minuten
gültig, einmal benutzbar); danach bleibt das Gerät 7 Tage angemeldet. Ohne `MAIL_TRANSPORT=smtp`
steht der Link in der Konsole der API. Wer dieses Postfach lesen kann, kann die Einstellungen
ändern – das Postfach also gut schützen.

Unter `/admin/requests` steht die Übersicht aller offenen Anfragen, kommenden Termine und
offenen Zahlungen. Ebenfalls dort: Studios (Adresse, Öffnungszeiten, Zahlungsweg), Räume und Angebote (Preis,
Dauer, Übersetzung). Neue Standorte entstehen weiterhin über den Seed bzw. die Datenbank.

**Für einen Kunden buchen** (`/admin/book`, Link in der Übersicht der Anfragen): Angebot wählen –
auch eines, das im Formular nicht erscheint –, eine freie Zeit antippen (ohne den Vorlauf von
24 h), Name und E-Mail des Kunden eingeben. Der Termin ist sofort bestätigt; der Kunde erhält
nur die Zusage (Kalendereintrag, Zahlungsinformationen, Link zum Absagen). Reihenfolge wie beim
Bestätigen: zuerst den Raum im System des Studios buchen, dann speichern – die Kalender werden
beim Speichern nicht nochmals gelesen, geprüft werden nur die eigenen bestätigten Termine samt
Reisezeit.

**Serien:** Werden mehrere Zeiten angekreuzt (auch über mehrere Wochen, die Auswahl bleibt beim
Blättern erhalten), bilden sie eine Serie: eine Zusage mit allen Terminen und Kalendereinträgen,
**eine Rechnung über das Total**. Kann einer der Termine nicht gebucht werden, wird keiner
gebucht. Eine Serie wird nicht zurückerstattet. Sagt der Kunde einen Termin mindestens 7 Tage
vorher ab (einstellbar unter «Regeln»), ist er nachzuholen; bei späterer Absage verfällt er.
Sagt die Betreiberin ab, ist er immer nachzuholen. Die Übersicht zeigt unter «Nachzuholen», wo
noch ein Ersatztermin fehlt; «Ersatztermin buchen» bucht ihn in die Serie – ohne neue Rechnung,
der Kunde erhält dafür eine Zusage. «Bezahlt» gilt für die ganze Serie.

**Termine im eigenen Kalender** (unten in der Übersicht der Anfragen): «Adresse erstellen»
erzeugt eine Adresse (`/feed/….ics`), die sich in jeder Kalender-App abonnieren lässt. Sie
zeigt die bestätigten Termine (30 Tage zurück und alle künftigen) mit Name, Angebot, Studio und
Raum, ohne E-Mail und Telefon. Die Adresse ist der Schlüssel: Wer sie kennt, kann die Termine
lesen. «Neue Adresse» macht die alte sofort ungültig, «Ausschalten» ebenso. Wie oft gelesen
wird, bestimmt die Kalender-App – Google Calendar braucht für abonnierte Kalender teils viele
Stunden. Diesen Kalender nicht als «Blockiert»-Kalender eintragen (das System kennt die Termine
schon).

Fällt etwas still aus, erhält die Betreiberin eine E-Mail: ein Kalender ist nicht mehr lesbar,
eine E-Mail wurde nach allen Versuchen aufgegeben, oder eine Zusage ging ohne QR-Rechnung hinaus.

## Prüfen

```sh
pnpm lint
pnpm typecheck
pnpm test
```

## Status

Stand 2026-12-07: Die Kalender-Anbindung ist gebaut – iCal-Feeds und Google Calendar (Dienstkonto,
nur lesend), Zwischenspeicher mit Rückfall auf den letzten guten Stand, `CALENDAR_PROVIDER=live`.
Getestet ist sie mit Beispiel-Feeds und einem gefälschten HTTP-Client sowie von Hand gegen einen
lokalen Feed-Server; **der Test gegen echte Kalender steht aus** (siehe «Kalender anbinden»).
`pnpm lint`, `pnpm typecheck`, `pnpm test` und `pnpm format:check` sind grün.
Anfragen können abgesendet, per Link bestätigt oder abgelehnt und als bezahlt markiert werden; die
E-Mails dazu sind gebaut, aber **noch nie über einen echten Mail-Anbieter verschickt** worden.
Personendaten werden nach 60 Tagen reduziert bzw. anonymisiert.
Das Formular ist gebaut und lokal im Browser durchgespielt, aber noch nicht in die Webseite
eingebaut.
Die Betreiberin kann andere Zeiten vorschlagen und Termine stornieren; der Kunde nimmt per Link
an, zieht zurück oder sagt ab.
Die Zusage enthält eine QR-Rechnung, sobald der Zahlungsempfänger erfasst ist; mit einer echten
Banking-App ist sie noch nicht gescannt worden.
Noch nicht umgesetzt: Einbau in die Webseite, Kalenderquellen erfassen, Deployment.
Details im Abschnitt «Stand» in [CLAUDE.md](CLAUDE.md).
