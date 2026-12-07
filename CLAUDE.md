# Studio Booking System

Anfragesystem für Pilates-Einzeltraining an zwei Standorten (Zug, Zürich). Massgeblich für alle
Anforderungen ist das Pflichtenheft: `docs/pflichtenheft.md` (Export des Claude Docs; bei
Abweichungen gilt das Doc). Offene Fragen und getroffene Annahmen: `docs/offene-fragen.md` –
dort nachführen statt raten.

## Kernregeln (Kurzfassung)

- Lean Start: Kunde fragt an, Betreiberin bestätigt manuell und bucht das Studio selbst (PTminder
  in Zug, Kenko in Zürich). Das System **liest** Studio-Kalender nur und schreibt nie hinein.
- Anfragbar an Standort X = (eigene Verfügbarkeit an X − Blockierungen) ∩ (mindestens ein Raum
  eines Studios an X frei) − offene Anfragen − bestätigte Termine.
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
- `apps/api` – Hono (Node), Zod-Validierung; später `@hono/zod-openapi`.
  - `src/slots/service.ts` – `getSlots(deps, query)`: lädt Konfiguration und Termine über
    `SlotsRepository`, Kalender über `CalendarProvider`, ruft `computeSlots` auf. Frameworkfrei
    und mit In-Memory-Implementierungen getestet.
  - `src/calendar/provider.ts` – `CalendarProvider`-Interface (nur lesend). Implementierungen:
    In-Memory (Tests), Dev-Fixture, «Unavailable». Google Calendar und iCal folgen.
  - `src/routes/` – dünne HTTP-Schicht. `GET /v1/slots?locations=zug,zuerich&offer=…&from=…&to=…`
  - `src/db/` – Drizzle-Schema (`schema.ts`), Client, Seed, `DrizzleSlotsRepository`.
    Migrationen in `apps/api/drizzle/` (von `drizzle-kit generate` erzeugt, nie von Hand editieren).
- `packages/widget` – Buchungsformular (Vue), später zusätzlich als Web Component. Nur Gerüst.
- `apps/admin` – noch nicht angelegt (Lean Start: signierte Links in E-Mails).

## Datenmodell

Postgres mit Drizzle. **Jede Tabelle hat `tenant_id`**, jede Abfrage filtert danach (vorerst ein
Mandant, `TENANT_SLUG`). Tabellen: `tenants`, `settings` (Verfügbarkeitsregeln, eine Zeile je
Mandant), `locations`, `studios` (Öffnungszeiten als JSON), `rooms`, `offers`,
`calendar_sources` (Rolle `room` / `own_availability` / `own_blocked`, Typ `google` / `ical`,
Semantik `busy` / `free`), `requests` (inkl. Zahlungsfelder), `request_events`
(Statusprotokoll).

Statusmodell der Anfrage (Code ↔ Pflichtenheft): `requested` angefragt, `confirmed` bestätigt,
`declined` abgelehnt, `alternative_proposed` Alternative vorgeschlagen, `expired` abgelaufen
(24 h), `cancelled` storniert. `requested` (bis `expires_at`) und `confirmed` blockieren den Slot.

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

- Code, Bezeichner, Kommentare und Commit-Nachrichten auf Englisch; Dokumentation und Texte für
  Kunden auf Deutsch in Schweizer Schreibweise («ss» statt «ß»).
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

Zweite Session (2026-12-06), mit Zugriff auf die npm-Registry. Das Gerüst der ersten Session ist
jetzt vollständig installiert und ausgeführt:

- `pnpm install` läuft ohne Peer-Dependency-Warnungen; die Versionsbereiche in den `package.json`
  blieben unverändert, `pnpm-lock.yaml` ist eingecheckt (u. a. TypeScript 5.9, ESLint 9,
  typescript-eslint 8, Vitest 2, Vite 5, Hono 4, Drizzle ORM 0.38 / Kit 0.30, Zod 3, Vue 3.5).
- `pnpm lint`, `pnpm typecheck`, `pnpm test` und `pnpm format:check` sind grün (core 57 Tests, api
  21 Tests inkl. `slots.route.test.ts`; das Widget hat noch keine Tests). Einzige Korrektur am
  Code: `apps/api/src/slots/service.ts` mit dem installierten Prettier neu formatiert.
- Migration `apps/api/drizzle/0000_wooden_baron_zemo.sql` erzeugt und eingecheckt. Gegen ein
  lokales Postgres 16 geprüft: `pnpm db:migrate`, `pnpm db:seed` (zweimal, idempotent), API mit
  `CALENDAR_PROVIDER=fixture`: `/health` und `/v1/slots` antworten mit 200.
- Der Seed legt ohne Schalter keine Kalenderquellen an, `/v1/slots` liefert dann eine leere
  Slot-Liste (gewollt, Sicherheitsprinzip). Nur für die lokale Entwicklung: `SEED_DEV_CALENDARS=true`
  legt Platzhalter-Quellen an (`db/seed-dev-calendars.ts`), die mit `CALENDAR_PROVIDER=fixture`
  Slots ergeben. Mit von Hand eingefügten Kalenderquellen und einem
  bestätigten Termin lieferte `DrizzleSlotsRepository` + Fixture-Provider die erwarteten Slots
  (Termin blockiert, Reisezeit-Puffer am anderen Standort).
- `vite build` des Widgets läuft durch. Nicht geprüft: `docker compose up` (lokal lief Postgres
  direkt).
- Schemaänderungen ab jetzt: `schema.ts` anpassen, `pnpm db:generate`, neue Migration einchecken.

Nächste Schritte: Google-Calendar-/iCal-Provider, «Anfrage absenden», E-Mails mit signierten
Links, QR-Rechnung, Deployment. Offene Fragen siehe `docs/offene-fragen.md`.
