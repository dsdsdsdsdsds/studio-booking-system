# Offene Fragen und Annahmen

Ergänzt die offenen Punkte in [pflichtenheft.md](./pflichtenheft.md), Abschnitt 15. Annahmen sind
im Code so umgesetzt und mit Tests belegt; bitte bestätigen oder korrigieren.

## Offene Fragen

### Fachlich

1. **Öffnungszeiten, Raumnamen, Adressen, Lagebeschreibung, Stundenpreise** von Studio Mojo und
   Studio xoxo fehlen. Der Seed enthält Platzhalter (täglich 07:00–21:00, «Raum 1/2 (Platzhalter)»).
2. **Standort-Zuordnung der eigenen Verfügbarkeit:** Kalender pro Standort oder Stichwort im Titel
   (Pflichtenheft, Abschnitt 4)? Umgesetzt ist «ein Verfügbar-Kalender pro Standort»
   (`calendar_sources.role = own_availability` mit `location_id`).
3. **Status «Alternative vorgeschlagen»:** Blockieren die 1–3 vorgeschlagenen Slots provisorisch,
   bis der Kunde antwortet (24 h)? Dafür fehlt noch eine Tabelle für Vorschläge. Aktuell blockieren
   nur `requested` (bis `expires_at`) und `confirmed`.
4. **Bestätigte Termine ausserhalb des Formulars** (geplante Stunden, Serien): Werden sie als
   Anfrage mit Status `confirmed` in der DB erfasst, oder genügt der Eintrag im Google Calendar
   («Blockiert»)? Im zweiten Fall kennt das System den Standort nicht und kann keinen
   Reisezeit-Puffer anwenden.
5. **Feed-Semantik und Feed-Typ je Raum** (Belegung bestätigt? iCal-Link von Kenko?) – beim
   Einrichten je Studio klären.
6. **Dürfen Studio-ID und Raum-ID in der öffentlichen Slot-Antwort stehen?** Aktuell ja (nur IDs
   und Lagebeschreibung, nie Name oder Adresse, vgl. K8). Alternative: nur Standort und Lage.
7. **Löschfrist für Kundendaten** (Abschnitt 12) ist nicht definiert.

### Technisch

8. **Code-Stil:** Der Nuxt-Kickstart (`pw-nuxt-kickstart`) lag in dieser Session nicht vor. Prettier
   ist mit `semi: false`, `singleQuote: true`, `printWidth: 100` angenommen – bitte mit dem
   Kickstart abgleichen.
9. **Parallelität** (Abschnitt 12): Der Schutz gegen zwei gleichzeitige Anfragen für denselben Slot
   (z. B. Exclusion Constraint oder serialisierte Transaktion) kommt mit «Anfrage absenden».
10. **Mandanten-Isolation in der DB:** Fremdschlüssel prüfen `tenant_id` noch nicht mit
    (zusammengesetzte Schlüssel oder Row Level Security). Für einen Mandanten unkritisch, vor dem
    SaaS-Ausbau zu entscheiden.
11. **Kalenderquellen im Seed:** Der Seed legt keine `calendar_sources` an, `CALENDAR_PROVIDER=fixture`
    liefert darum ohne Handarbeit keine Slots. Soll der Seed für die lokale Entwicklung
    Platzhalter-Quellen anlegen (z. B. hinter einem Schalter), oder bleibt das dem Einrichten der
    echten Kalender vorbehalten?
12. **Hauptversionen der Abhängigkeiten:** Die Bereiche der ersten Session lösen auf ESLint 9,
    Vitest 2, Vite 5, Zod 3 und Drizzle ORM 0.38 auf; von allen gibt es neuere Hauptversionen.
    Vorerst belassen (alles grün) – Aktualisierung vor dem Ausbau entscheiden.

## Annahmen in der Verfügbarkeitslogik

- **Vorlauf und Horizont** beziehen sich auf den Slot-Start und sind exakte Zeitspannen: frühester
  Start = jetzt + 24 h, spätester Start = jetzt + 42 Tage (jeweils inklusive), nicht «ab morgen
  00:00».
- **Reisezeit-Puffer** gilt vor und nach jedem Termin an einem anderen Standort, auch für offene
  Anfragen. Am gleichen Standort dürfen Termine direkt aneinander anschliessen.
- **Ein Slot braucht einen einzigen Raum für die ganze Dauer.** Zwei Räume, die je nur die Hälfte
  frei sind, ergeben keinen Slot. Gewählt wird der freie Raum mit der höchsten Priorität (Studio,
  dann Raum; kleinere Zahl gewinnt).
- **Freigabefenster-Feeds:** Die Fenster gelten selbst als freie Zeit, die Öffnungszeiten werden
  dabei nicht zusätzlich angewendet.
- **Veraltete eigene Kalender** (Regel 8 nennt nur Studio-Feeds): Ein veralteter
  «Verfügbar»-Kalender zählt als «nicht verfügbar»; ist ein «Blockiert»-Kalender veraltet, werden
  gar keine Slots angeboten. Ein Raum ohne Kalenderquelle gilt als belegt.
- **Zeitumstellung:** Dauer, Vorlauf und Puffer sind echte Minuten. Am letzten Sonntag im März
  fehlen die Startzeiten 02:00 und 02:30; am letzten Sonntag im Oktober gibt es sie zweimal.
- **`from`/`to` der API:** Datum (`YYYY-MM-DD`, ganzer Tag in Europe/Zurich, `to` inklusive) oder
  ISO-Zeitpunkt mit Offset (`to` exklusiv).
