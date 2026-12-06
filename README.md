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
| `packages/widget` | Buchungsformular (Vue), vorerst nur Gerüst                          |

## Lokal starten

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

Der Seed legt noch keine Kalenderquellen an, und Google/iCal sind noch nicht angebunden; die
Antwort enthält deshalb vorerst keine Slots (fehlende Daten gelten als «belegt»).
`CALENDAR_PROVIDER=fixture` liefert erfundene Daten, sobald Kalenderquellen in der DB stehen.

## Prüfen

```sh
pnpm lint
pnpm typecheck
pnpm test
```

## Status

Stand 2026-12-06: Abhängigkeiten sind installiert und im `pnpm-lock.yaml` festgehalten, die erste
Drizzle-Migration liegt unter `apps/api/drizzle/`. `pnpm lint`, `pnpm typecheck` und `pnpm test`
sind grün; Migration, Seed und `GET /v1/slots` wurden gegen ein lokales Postgres 16 geprüft.
Noch nicht umgesetzt: Google-/iCal-Anbindung, Anfrage absenden, E-Mails, QR-Rechnung, Deployment.
Details im Abschnitt «Stand» in [CLAUDE.md](CLAUDE.md).
