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
pnpm db:generate                     # erzeugt die Migration aus dem Drizzle-Schema (einmalig, siehe Status)
pnpm db:migrate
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

Stand der ersten Session: siehe Abschnitt «Stand» in [CLAUDE.md](CLAUDE.md). Wichtig: `pnpm install`
konnte in der Erstellungsumgebung nicht laufen; `pnpm-lock.yaml` und die Drizzle-Migration fehlen
deshalb noch und müssen beim ersten lokalen Setup erzeugt und eingecheckt werden.
