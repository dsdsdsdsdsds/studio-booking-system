# Offene Fragen und Annahmen

Ergänzt die offenen Punkte in [pflichtenheft.md](./pflichtenheft.md), Abschnitt 15. Annahmen sind
im Code so umgesetzt und mit Tests belegt; bitte bestätigen oder korrigieren.

## Offene Fragen

### Fachlich

1. **Öffnungszeiten, Raumnamen, Adressen, Lagebeschreibung, Stundenpreise** von Studio Mojo und
   Studio xoxo fehlen. Der Seed enthält Platzhalter (täglich 07:00–21:00, «Raum 1/2 (Platzhalter)»).
2. **Eigene Kalender und Standort-Zuordnung:** entschieden und umgesetzt (2026-12-07). Die
   Betreiberin speist mehrere eigene Kalender ein und legt je Kalender fest, ob seine Einträge
   generell freigeben oder generell blockieren (`role = own_availability` / `own_blocked`). Ein
   freigebender Kalender ohne `location_id` gilt für alle Standorte; die Zuordnung zu einem
   Standort bleibt möglich, ist aber kein Teil des Lean Starts. Zusätzlich wählbar:
   `settings.availability_mode = unless_blocked` («immer verfügbar, ausser wenn blockiert», ohne
   freigebenden Kalender). Noch offen: Blockierungen nur für einen Standort; Umschalten über eine
   Oberfläche (heute nur in der DB).
3. **Status «Alternative vorgeschlagen»:** umgesetzt (2026-12-07). Vorgeschlagene Zeiten
   blockieren wie offene Anfragen: standardmässig nicht (Frage 19), mit
   `pending_requests_block` bis zur Antwort des Kunden (24 h). Details unter «Annahmen bei
   Alternativen und Storno», offene Punkte in Frage 31.
4. **Bestätigte Termine ausserhalb des Formulars** (geplante Stunden, Serien): Werden sie als
   Anfrage mit Status `confirmed` in der DB erfasst, oder genügt der Eintrag im Google Calendar
   («Blockiert»)? Im zweiten Fall kennt das System den Standort nicht und kann keinen
   Reisezeit-Puffer anwenden.
5. **Feed-Semantik und Feed-Typ je Raum:** Die Raum-Kalender der Studios bilden laut Betreiberin
   immer die Belegung ab (`busy`), nicht Freigabefenster (2026-12-07). Noch offen: Feed-Typ je
   Studio (Google-Kalender oder iCal-Link, insbesondere bei Kenko).
6. **Dürfen Studio-ID und Raum-ID in der öffentlichen Slot-Antwort stehen?** Aktuell ja (nur IDs
   und Lagebeschreibung, nie Name oder Adresse, vgl. K8). Alternative: nur Standort und Lage.
7. **Löschfrist für Kundendaten** (Abschnitt 12): entschieden, 60 Tage – siehe Frage 23.

### Technisch

8. **Code-Stil:** Der Nuxt-Kickstart (`pw-nuxt-kickstart`) lag in dieser Session nicht vor. Prettier
   ist mit `semi: false`, `singleQuote: true`, `printWidth: 100` angenommen – bitte mit dem
   Kickstart abgleichen.
9. **Parallelität** (Abschnitt 12): umgesetzt (2026-12-07). Bestätigen prüft in einer je Mandant
   serialisierten Transaktion, dass kein anderer bestätigter Termin überlappt oder zu wenig
   Reisezeit lässt; von zwei gleichzeitigen Bestätigungen gewinnt genau eine. Halten offene
   Anfragen ihren Slot (`pending_requests_block`), gilt dasselbe schon beim Absenden.
10. **Mandanten-Isolation in der DB:** Fremdschlüssel prüfen `tenant_id` noch nicht mit
    (zusammengesetzte Schlüssel oder Row Level Security). Für einen Mandanten unkritisch, vor dem
    SaaS-Ausbau zu entscheiden.
11. **Kalenderquellen im Seed:** entschieden (2026-12-07). Der Seed legt nur mit
    `SEED_DEV_CALENDARS=true` Platzhalter-Quellen (`external_ref = dev-fixture`) für die lokale
    Entwicklung an; in Produktion bleibt der Schalter aus, echte Quellen kommen beim Einrichten.
12. **Hauptversionen der Abhängigkeiten:** Die Bereiche der ersten Session lösen auf ESLint 9,
    Vitest 2, Vite 5, Zod 3 und Drizzle ORM 0.38 auf; von allen gibt es neuere Hauptversionen.
    Vorerst belassen (alles grün) – Aktualisierung vor dem Ausbau entscheiden.

### Kalender-Anbindung (neu, Session 3)

13. **Dienstkonto statt OAuth:** Das Pflichtenheft (Abschnitt 8) nennt «OAuth für mein Konto»;
    gebaut ist der Lesezugriff über ein Google-Dienstkonto (Scope `calendar.readonly`). Folge:
    Jeder Kalender muss ausdrücklich mit der Dienstkonto-Adresse geteilt werden – auch die
    Raum-Kalender der Studios. Können die Studios das, oder hat die Betreiberin dort das Recht
    «Freigabe verwalten»? Falls nicht, braucht es OAuth mit ihrem Konto.
    Entschieden (2026-12-07): OAuth vorerst nicht umsetzen; erst bei Mojo und xoxo nachfragen. Das Schreiben von
    vorläufigen/bestätigten Terminen in den eigenen Kalender (Abschnitt 6) ist mit dem
    Nur-Lese-Zugriff bewusst nicht möglich und später separat zu lösen.
14. **«Frei» markierte und ganztägige Termine:** umgesetzt als Option je Kalender (2026-12-07).
    Google markiert ganztägige Termine standardmässig als «Frei»; ohne Einstellung gilt deshalb
    die vorsichtige Lesart (siehe Annahmen unten). Je Kalender umstellbar mit `count_all_day` und
    `count_free_marked` in `calendar_sources`.
15. **Vorläufige Termine** (Status «tentative»): entschieden und umgesetzt (2026-12-07). Sie
    blockieren in Studio- und «Blockiert»-Kalendern; je Kalender umstellbar mit `count_tentative`.
16. **Zeitzone für ganztägige und «floating» Termine:** entschieden (2026-12-07). Massgeblich ist
    die Zeitzone, in der das Studio steht. Heute gilt fest Europe/Zurich (`DEFAULT_TIMEZONE`), was
    für Zug und Zürich dasselbe ist; beim Ausbau auf die Zeitzone des Standorts
    (`locations.timezone`) umstellen.
17. **Abruf nur bei Bedarf:** entschieden (2026-12-07). Für den Lean Start genügt es, dass Kalender
    bei einer Slot-Abfrage geladen werden (danach 2 min zwischengespeichert). Ein
    Hintergrund-Abgleich folgt, sobald die Admin-Anzeige des Sync-Status (A8) kommt oder die erste
    Ladezeit stört.
18. **Abgelehnte Einladungen:** umgesetzt als Option je Kalender (2026-12-07). Ohne Einstellung
    blockiert eine abgelehnte Einladung im «Blockiert»-Kalender weiterhin; mit
    `count_declined = false` zählt sie nicht. Erkennbar nur bei Google-Kalendern (Antwort des
    Kalender-Inhabers); ein iCal-Feed verrät nicht, wessen Kalender er ist. Dafür wird von Google
    zusätzlich der Antwortstatus der Teilnehmer gelesen, weiterhin ohne Namen und Adressen.

### Rückmeldungen der Betreiberin (2026-12-07)

19. **Offene Anfragen blockieren nicht** – entschieden, im Pflichtenheft nachgeführt (2026-12-07; wich ursprünglich ab, Abschnitt 5
    «− offene Anfragen», Abschnitt 6 Schritt 2 «sofort als vorläufig … blockiert»). Grund: Ohne
    Standort-Zuordnung würde jede Anfrage auch den anderen Standort samt Reisezeit sperren. Neu
    sperrt erst die Bestätigung. Folgen: Mehrere Kunden können dieselbe Zeit anfragen, die
    Betreiberin bestätigt eine und lehnt die anderen ab oder schlägt Alternativen vor; der
    Kundentext darf keinen reservierten Slot versprechen. Umgesetzt als Einstellung
    `settings.pending_requests_block` (Standard `false`). **Das Claude Doc des Pflichtenhefts ist
    noch nicht angepasst.**
20. **Arbeitszeiten in einer Oberfläche:** Im Modus «immer verfügbar, ausser wenn blockiert» gelten
    die Öffnungszeiten der Studios. Eigene Arbeitszeiten (z. B. je Wochentag) sollen später in
    einer Oberfläche gepflegt werden können statt über einen Kalender. Kein Teil des Lean Starts,
    noch nicht gebaut.

### Anfrage absenden (neu, 2026-12-07)

21. **E-Mails und Bestätigen per Link:** umgesetzt (2026-12-07), aber noch nie über einen
    echten Mail-Anbieter verschickt. Es fehlen SMTP-Zugang, Absender- und eigene Adresse (README,
    «E-Mails einrichten»).
22. **Rate-Limit hinter einem Proxy:** Gezählt wird je Client-Adresse (5 Versuche pro 10 min).
    Läuft die API hinter einem Reverse Proxy, muss `CLIENT_IP_HEADER` gesetzt sein, sonst teilen
    sich alle Besucher ein Limit. Beim Deployment festlegen. Das Limit liegt im Arbeitsspeicher
    einer Instanz.
23. **Aufbewahrung der Kundendaten** (vgl. Frage 7): entschieden und umgesetzt (2026-12-07),
    Frist 60 Tage (`settings.retention_days`), Prüfung alle 5 Minuten im API-Prozess:
    - **Vergangene, bestätigte Termine** bleiben als Chronik: 60 Tage nach dem Termin werden
      E-Mail, Telefon und Nachricht gelöscht; Name, Datum, Standort, Angebot, Betrag,
      Anfragenummer und Zahlungsstatus bleiben.
    - **Solange ein Termin nicht als bezahlt markiert ist**, bleiben die Kontaktdaten erhalten.
      «Als bezahlt markieren» ist ein Knopf auf der Link-Seite der Betreiberin. Wird er nie
      gedrückt, bleiben die Kontaktdaten dieses Termins dauerhaft erhalten.
    - **Abgelehnte, abgelaufene und stornierte Anfragen:** 60 Tage nach dem letzten Statuswechsel
      werden Name, E-Mail, Telefon, Nachricht und Notizen im Statusprotokoll gelöscht. Die
      Anfrage bleibt ohne Personenbezug für die Statistik.
    - Noch offen: Auskunfts- und Löschbegehren einzelner Kunden vor Ablauf der Frist (heute nur
      von Hand in der DB); stornierte Termine mit noch geschuldetem Betrag (kommt mit dem Storno).

24. **Texte und Anrede:** entschieden (2026-12-07): im Deutschen Du-Form, in E-Mails und im
    Formular; Ich-Perspektive der Betreiberin, unterschrieben mit dem Namen des Mandanten. Die
    Texte stehen je Sprache in Wörterbüchern im Code, nicht in pflegbaren Vorlagen, wie es das
    Pflichtenheft (Abschnitt 10) vorsieht – kommt mit einer Oberfläche. Bitte die deutschen und
    englischen Texte einmal durchlesen.
25. **Lücken gegenüber dem Pflichtenheft bei den E-Mails:**
    - Erledigt seit 2026-12-07: QR-Rechnung in der Zusage (Frage 32). Solange kein
      Zahlungsempfänger erfasst ist, sagt der Text weiterhin «Die Zahlungsinformationen erhältst
      du separat» – das muss die Betreiberin dann von Hand einlösen.
    - «Kalendereinladung» ist ein angehängter Kalendereintrag (.ics), keine Einladung mit Zusage.
    - Erledigt seit 2026-12-07: Erinnerung an die Betreiberin 4 h vor Ablauf (A6), einmal je
      Frist, mit denselben Links wie die Benachrichtigung; Vorlauf einstellbar
      (`settings.expiry_reminder_hours`, 0 = aus). Geprüft wird alle 5 Minuten. Keine Erinnerung
      für Vorschläge, die beim Kunden liegen.
    - Die Erinnerung an den Kunden 24 h vor dem Termin fehlt (im Pflichtenheft «optional, im
      Lean Start nicht nötig»).
    - Erledigt seit 2026-12-07: Storno-Link in der Zusage, «Alternative vorschlagen» (A2/A3).
26. **Link der Betreiberin:** Wer den Link aus der Benachrichtigung hat, kann die Anfrage
    bestätigen, ablehnen und als bezahlt markieren – ohne Login (so im Pflichtenheft, Abschnitt
    8). Er gilt bis 90 Tage nach dem Termin. Genügt das, oder soll die Seite zusätzlich geschützt
    werden (z. B. Passwort)?
27. **Fehlgeschlagener Versand:** Eine E-Mail wird über rund 1.3 Tage sieben Mal versucht, danach
    aufgegeben. Das steht nur im Log und in `mail_outbox`; die Betreiberin wird nicht aktiv
    benachrichtigt (wie bei Sync-Fehlern, Abschnitt 12 «Betrieb»). Ist ihre eigene
    Benachrichtigung betroffen, erfährt sie von der Anfrage nichts.

28. **Formular – Entscheide vom 2026-12-07:**
    - **Webseite:** ziemlich sicher Nuxt (Vue). Das Formular ist eine Vue-Komponente und lässt
      sich dort direkt einbauen; die Web-Component-Variante ist dafür nicht nötig. Noch nie in
      einer Nuxt-Seite ausprobiert.
    - **Links zu Datenschutz und AGB:** als Einstellung definierbar (`settings.privacy_url`,
      `settings.terms_url`), umgesetzt. Die Oberfläche zum Bearbeiten fehlt noch.
    - **Farben:** über CSS-Variablen der Webseite (`--booking-accent` u. a.), so bleibt das
      Erscheinungsbild an einer Stelle. Eine Farbeinstellung in der Oberfläche wäre erst für
      fremde Mandanten (SaaS) sinnvoll – offen, ob gewünscht.
    - **Mehrsprachigkeit:** Pflicht (im Pflichtenheft K10 noch «Kann» – **Doc nicht angepasst**),
      Englisch als Standard, Deutsch als erste Erweiterung. Umgesetzt in Formular, E-Mails und
      Seiten der Betreiberin.
29. **Sprachen – offen:**
    - Sprache der Betreiberin: angenommen Deutsch (`settings.operator_locale = de` im Seed),
      obwohl Englisch der Standard ist. Bitte bestätigen.
    - Übersetzung der Angebote: «Einzelstunde» → «Private session» ist ein Platzhalter.
      Lagebeschreibungen und Raumnamen der Studios brauchen ebenfalls englische Texte.
    - Standortnamen (Zug, Zürich) sind nicht übersetzbar.
    - Die Nachricht beim Ablehnen wird so weitergegeben, wie die Betreiberin sie schreibt – sie
      sieht dafür auf ihrer Seite, in welcher Sprache der Kunde angefragt hat.
    - Fehlermeldungen der API selbst sind englisch; das Formular zeigt eigene Texte.
30. **KI-Assistenten als Kunden:** ausdrücklich unterstützt (Entscheid 2026-12-07). Ein Assistent
    kann im Auftrag eines Kunden anfragen – über das Formular (beschriftete Standardfelder, kein
    Captcha) oder direkt über die API. Dafür gibt es `GET /v1/openapi.json` (OpenAPI 3.1) und
    `GET /llms.txt` (Kurzanleitung mit Regeln).
    - **Herkunft:** Ein Assistent gibt sich mit `submittedBy: "assistant"` zu erkennen
      (`requests.submitted_by`); die Betreiberin sieht das in der Benachrichtigung und auf ihrer
      Seite. Es ist eine eigene Angabe des Absenders und nicht prüfbar.
    - **Spamschutz bleibt unbeschrieben:** Die öffentlichen Beschreibungen sagen nichts darüber,
      wie der Spamschutz funktioniert (ein Test stellt das sicher). Ein Programm, das sich an die
      Beschreibung hält, sendet das versteckte Feld ohnehin nicht.
    - **Schwäche des Spamschutzes:** Das versteckte Feld hält nur einfache Bots auf, die blind
      alle Felder ausfüllen. Wer die API direkt anspricht, umgeht es – mit oder ohne Anleitung.
      Wirksam bleiben Rate-Limit und die manuelle Bestätigung.
    - **Beschriftung des versteckten Felds:** entschieden (2026-12-07), bleibt «Leave this field
      empty». Lieber verrät es sich einem Bot, als dass eine echte Anfrage eines Assistenten
      stillschweigend verworfen wird.
    - **Stärkerer Schutz:** entschieden (2026-12-07), der Lean Start beginnt ohne. Bekanntes
      Risiko: Jede Anfrage löst eine E-Mail an die angegebene Adresse aus, jemand kann so
      fremden Adressen unerwünschte E-Mails schicken lassen (höchstens 5 pro 10 Minuten je
      Absender). Nachrüsten, sobald Spam auftritt: unsichtbare Prüfung (z. B. Cloudflare
      Turnstile) oder Bestätigungslink, bevor die Anfrage zählt.
    - Die Einwilligung gibt der Assistent im Namen des Kunden; prüfen lässt sich das nicht.
    - Mit einem echten Assistenten ist das noch nicht ausprobiert.
    - **Erweiterung für Agenten – Konzept (2026-12-16), noch nichts gebaut.** Stand heute: Ein
      Agent liest `GET /v1/slots` und sendet mit `POST /v1/requests` **eine** Zeit. Die Antwort
      enthält Anfragenummer, Status `requested` und Antwortfrist. Alles Weitere (Zusage,
      Vorschläge, Absage) erfährt nur der Kunde per E-Mail; sein Link (`/r/c1.…`) steht nur
      dort. Vier Lücken, je mit Vorschlag und den Entscheiden der Betreiberin:

      **(1) Mehrere akzeptable Termine in einer Anfrage**
      - _Heute:_ Eine Anfrage = eine Zeit. Wer drei Zeiten akzeptiert, schickt drei Anfragen:
        drei Eingangsbestätigungen, drei Benachrichtigungen, drei von fünf erlaubten Anfragen
        je 10 Minuten verbraucht – und die Betreiberin könnte versehentlich zwei davon
        bestätigen (zwei Zusagen, zwei Rechnungen).
      - _Vorschlag:_ Die Anfrage bleibt **eine** Anfrage mit einer ersten Wahl (`start`, wie
        heute) und trägt zusätzlich eine geordnete Liste weiterer akzeptabler Zeiten
        (`alsoAcceptable: [{ location, start }]`). Gespeichert wie die Alternativen der
        Betreiberin (gleiche Form wie `request_proposals`: Standort, Studio, Raum, Zeit), aber
        als «vom Kunden vorab akzeptiert» gekennzeichnet. Jede Zeit wird beim Absenden wie
        heute geprüft (muss jetzt anfragbar sein). Auf der Seite der Anfrage sieht die
        Betreiberin alle Zeiten und bestätigt **eine** davon direkt – die Anfrage wird auf
        diese Zeit verschoben (derselbe Mechanismus wie bei einer angenommenen Alternative)
        und im selben Schritt bestätigt, ohne Rückfrage beim Kunden. Eine Eingangsbestätigung
        und eine Benachrichtigung mit allen Zeiten; die Zusage nennt die gewählte.
      - _Entscheide:_ (a) Wie viele Zeiten höchstens (Vorschlag: 5 inkl. erster Wahl)?
        (b) Dürfen die Zeiten an verschiedenen Standorten liegen (Vorschlag: ja), aber nur ein
        Angebot je Anfrage (Vorschlag: ja)? (c) Ist eine der Zeiten beim Absenden nicht (mehr)
        anfragbar: ganze Anfrage ablehnen oder nur die gültigen übernehmen und in der Antwort
        sagen, welche (Vorschlag: gültige übernehmen, mindestens eine muss gültig sein)?
        (d) Falls «offene Anfragen blockieren» eingeschaltet ist: hält dann nur die erste Wahl
        ihre Zeit oder alle (Vorschlag: nur die erste)? (e) Nur über die API oder auch im
        Formular für Menschen (Vorschlag: zuerst nur API)?

      **(2) Idempotenz-Schlüssel für `POST /v1/requests`**
      - _Heute:_ Schutz nur über den Inhalt: gleiche E-Mail, gleicher Standort, gleiches Angebot
        und gleiche Zeit, solange die Anfrage offen ist ⇒ `200` mit der bestehenden Anfrage,
        keine zweite E-Mail. Lücken: Ist die erste Anfrage inzwischen bestätigt, abgelehnt
        oder verfallen, legt ein verspäteter Wiederholversuch eine **neue** Anfrage an; ein
        Wiederholversuch mit leicht anderem Inhalt ebenso; mit mehreren Zeiten (1) wird der
        Vergleich über den Inhalt unscharf. Ein Agent kann zudem nicht unterscheiden, ob sein
        erster Versuch angekommen ist.
      - _Vorschlag:_ Optionaler Header `Idempotency-Key` (vom Absender gewählte Zeichenfolge,
        z. B. eine UUID, höchstens 255 Zeichen). Gespeichert an der Anfrage
        (`requests.idempotency_key`, eindeutig je Mandant) zusammen mit einem Fingerabdruck
        des Inhalts. Gleicher Schlüssel + gleicher Inhalt ⇒ `200` mit der ursprünglichen
        Antwort und dem **heutigen** Status, egal wie viel Zeit vergangen ist; gleicher
        Schlüssel + anderer Inhalt ⇒ `422 idempotency_key_reused`, nichts wird gespeichert.
        Der bisherige Schutz über den Inhalt bleibt für Absender ohne Schlüssel (Formular).
      - _Entscheide:_ (a) Wie lange gilt ein Schlüssel (Vorschlag: so lange wie die Anfrage
        selbst gespeichert ist; Alternative: 24 h)? (b) Zählen Wiederholungen mit bekanntem
        Schlüssel gegen das Rate-Limit (Vorschlag: ja, sonst lässt sich darüber beliebig oft
        anfragen)? (c) Soll die Anleitung für Assistenten den Schlüssel nur empfehlen oder
        verlangen (Vorschlag: empfehlen)?

      **(3) Abfragbarer Status ohne E-Mail-Link**
      - _Heute:_ Der Agent kennt nach dem Absenden nur die Anfragenummer. Ob bestätigt,
        abgelehnt, verfallen oder ob Alternativen vorgeschlagen wurden, steht nur in den
        E-Mails an den Kunden. Die Anfragenummer allein taugt nicht als Schlüssel (kurz,
        erratbar).
      - _Vorschlag:_ Die Antwort auf `POST /v1/requests` enthält neu einen **Status-Link**
        (`statusUrl`), signiert wie die übrigen Links, aber eine eigene Art, die **nur lesen**
        darf. `GET /v1/requests/{token}` liefert als JSON: Anfragenummer, Status, Zeit,
        Standort, Angebot, Antwortfrist, bei «Alternative vorgeschlagen» die vorgeschlagenen
        Zeiten, bei einem bestätigten Termin die Absagefrist. Keine Kontaktdaten des Kunden in
        der Antwort. Gültig wie der Link des Kunden (bis 60 Tage nach dem Termin). Den Link
        gibt es nur in der Antwort auf das **erste** Absenden und bei einer Wiederholung mit
        passendem Idempotenz-Schlüssel (2) – nicht bei der Erkennung über den Inhalt, sonst
        käme jeder an den Status, der E-Mail und Zeit eines Kunden errät. Abfragen ist ein
        eigener, grosszügigerer Rate-Limit-Topf; die Antwort nennt, wann sich Nachfragen
        frühestens lohnt.
      - _Entscheide:_ (a) Nur lesen – oder soll ein Agent mit einem zweiten, stärkeren Link
        auch **handeln** dürfen (Vorschlag annehmen, Anfrage zurückziehen, Termin absagen;
        Vorschlag: zuerst nur lesen)? (b) Darf die Antwort nach der Zusage Studio und Adresse
        enthalten (die Seite des Kunden zeigt sie dann; Vorschlag: ja, vorher nie – K8)?
        (c) Reicht Nachfragen (Polling), oder soll ein Agent später eine Adresse hinterlegen
        können, an die das System Statuswechsel meldet (Webhook; Vorschlag: vorerst nur
        Nachfragen)? (d) Soll der Status-Link auch in der Eingangsbestätigung an den Kunden
        stehen (Vorschlag: nein, der Kunde hat seinen eigenen Link)?

      **(4) Abgleich-Endpunkt für Terminvorschläge**
      - _Heute:_ Ein Agent holt mit `GET /v1/slots` alle freien Zeiten eines Zeitraums (bis
        6 Wochen) und gleicht selbst ab. Das funktioniert, liefert aber viel mehr Daten als
        nötig, und «die nächste freie Zeit neben meinem Wunsch» muss er selbst suchen.
      - _Vorschlag:_ `POST /v1/slots/match` mit Angebot, optional Standorten und einer Liste
        von Wunschzeiten (`candidates: [{ start, location? }]`). Antwort je Wunschzeit:
        `available: true` mit der Zeit, wie `/v1/slots` sie liefert – oder `available: false`
        und `next`: die nächste anfragbare Zeit (oder `null`). Gleiche Berechnung wie
        `/v1/slots` (eine Abfrage über den ganzen Bereich), nur lesend, speichert nichts,
        braucht keine Personendaten. **«Passt» ist eine Momentaufnahme, keine Reservation** –
        wie überall sperrt erst die Bestätigung. Der Grund, warum eine Zeit nicht passt, wird
        nicht genannt (weder «Studio belegt» noch «Trainerin nicht verfügbar»), damit der
        Endpunkt nicht mehr verrät als `/v1/slots`. Danach sendet der Agent die passenden
        Zeiten in **einer** Anfrage (1).
      - _Entscheide:_ (a) Wie viele Wunschzeiten je Aufruf (Vorschlag: 10)? (b) Was heisst
        «nächste Alternative»: die nächste **spätere** Zeit oder die zeitlich **nächstgelegene**
        davor oder danach (Vorschlag: nächstgelegene, bei Gleichstand die spätere)? (c) Nur am
        selben Tag oder beliebig weit (Vorschlag: höchstens 7 Tage entfernt, sonst `null`)?
        (d) Nur am gewünschten Standort oder an allen angefragten (Vorschlag: zuerst gleicher
        Standort, sonst ein anderer der angefragten)? (e) Wunschzeit, die nicht auf die volle
        oder halbe Stunde fällt: ablehnen oder als «passt nicht» mit nächster Zeit beantworten
        (Vorschlag: Letzteres)? (f) Eigenes Rate-Limit (Vorschlag: 30 Aufrufe je 10 Minuten)?

      **Übergreifend**
      - _Reihenfolge (Vorschlag):_ (2) → (3) → (4) → (1). (2) und (3) sind klein und ändern
        nichts für die Betreiberin; (4) ist nur lesend; (1) greift in ihre Seite, die E-Mails
        und das Bestätigen ein und braucht eine Schemaänderung.
      - Jeder Punkt erweitert die öffentlichen Antworten: `openapi.ts` und `llms.txt` sind
        nachzuführen (der Test prüft die Schemas), der Spamschutz bleibt unbeschrieben.
      - (3) und (4) öffnen neue lesende Zugänge ohne Formular. Sie fallen nicht unter den
        Spamschutz des Absendens und brauchen eigene Rate-Limits.
      - _Entscheid:_ Bleibt es bei der HTTP-Schnittstelle, oder soll später zusätzlich ein
        eigener Zugang für Assistenten dazukommen (z. B. ein MCP-Server, der dieselben vier
        Aufrufe anbietet)? Nicht Teil dieses Konzepts.

31. **Alternativen und Storno – Entscheide vom 2026-12-07:**
    - **Annahme einer Alternative bestätigt nicht automatisch** – bleibt so. Nimmt der Kunde
      einen Vorschlag an, ist die Anfrage für diese Zeit wieder offen: Die Betreiberin bucht das
      Studio und bestätigt wie gewohnt.
    - **«Geplante Stunden»** (Serie, Stornofrist 7 Tage) sind nicht abgebildet – so vermerkt.
      Es gilt überall die Frist `settings.free_cancellation_hours` (24 h, Abschnitt 11.3).
    - **Vorschläge zurückziehen oder ersetzen:** umgesetzt. Solange der Kunde nicht geantwortet
      hat, kann die Betreiberin die Vorschläge zurückziehen (Anfrage ablehnen, mit Nachricht)
      oder durch andere Zeiten ersetzen (neue E-Mail, Frist beginnt neu).
    - **Kunde kann eine offene Anfrage zurückziehen** (Link in der Eingangsbestätigung) –
      bestätigt von der Betreiberin (2026-12-07); im Pflichtenheft nachgeführt.
    - **Geld fliesst nie automatisch:** Bleibt nach später Absage der Betrag geschuldet oder ist
      eine Rückerstattung fällig, steht das in der E-Mail an die Betreiberin und auf ihrer Seite;
      einziehen bzw. zurückzahlen muss sie selbst.
    - **Link des Kunden:** Wer die E-Mail des Kunden hat, kann für ihn annehmen, zurückziehen
      oder absagen – ohne Login. Der Link gilt bis 60 Tage nach der ursprünglich angefragten
      Zeit. Er ist ein anderer als der Link der Betreiberin und öffnet deren Seite nicht.

32. **QR-Rechnung in der Zusage (neu, 2026-12-07)** – gebaut nach Abschnitt 11.2, mit diesen
    Annahmen und offenen Punkten:
    - **Braucht von der Betreiberin:** Name, Adresse (Strasse, Nummer, PLZ, Ort) und IBAN des
      Kontos (Schweiz oder Liechtenstein; normale IBAN oder QR-IBAN). Erfasst wird das in den
      Einstellungen des Mandanten (`settings.payee_*`, vorerst direkt in der DB), nie im
      Repository. Ohne diese Angaben wird keine Rechnung erzeugt.
    - **Noch nie mit einer E-Banking-App gescannt.** Der QR-Code wurde nur mit einer
      QR-Bibliothek zurückgelesen und gegen den Standard geprüft. Vor dem Start bitte eine
      Rechnung mit der eigenen Banking-App scannen (ohne zu zahlen).
    - **Referenz = Anfragenummer:** Bei normaler IBAN steht sie lesbar in der Referenz
      (`RF37 ATES T1` für `A-TEST1`), bei QR-IBAN als Zahl; zusätzlich immer als Mitteilung.
      Die Referenz steht auch auf der Seite der Betreiberin, zum Abgleich im E-Banking.
    - **Mehrwertsteuer – entschieden (2026-12-07): Die Betreiberin ist MWST-pflichtig.** Das PDF
      ist darum eine Rechnung: MWST-Nummer beim Absender, Rechnungsdatum, Name des Kunden,
      Leistung und Termin, Betrag mit Satz und enthaltenem Steuerbetrag. Nummer und Satz sind
      Einstellungen (`settings.vat_number`, `vat_rate_basis_points`, 810 = 8.1 %); ohne beide
      erscheint keine MWST-Zeile. **Bestätigt von der Betreiberin (2026-12-07):** Die Preise
      verstehen sich inklusive MWST. Zum Satz lautete die Antwort «stimmt» – verstanden als
      8.1 % wie im Muster; beim Einrichten nochmals nachfragen (im Code ist kein Satz fest
      hinterlegt). Offen bleibt der Empfänger: Auf der Rechnung steht nur der Name. Bis CHF 400
      verlangt das Gesetz keine Angaben zum Empfänger; für höhere Beträge (z. B. eine Serie auf
      einer Rechnung) müsste das Formular den Wohnort erheben. Die Adresse aus dem
      Zahlungseingang im E-Banking ersetzt das nicht (sie steht nicht auf der Rechnung).
    - **Zahlungsfrist – entschieden (2026-12-07): sofort fällig.** Steht auf der Rechnung und im
      Text der Zusage.
      Vor der Anfrage steht es nur in den AGB (Entscheid: «AGB reicht», kein Satz im Formular)
      – die AGB müssen es also enthalten, und `settings.terms_url` muss gesetzt sein.
    - **Adresse des Kunden – entschieden und gebaut (2026-12-07):** Das Formular fragt sie
      nicht ab. Jeder Termin bleibt eine eigene Rechnung (unter CHF 400 braucht es keine Angaben
      zum Empfänger). Wer eine Rechnung mit Adresse will (z. B. für die Krankenkasse), trägt sie
      nach der Zusage auf seiner Seite ein (Link aus der Zusage) und erhält die Rechnung
      nochmals per E-Mail, mit Adresse und als Zahlungspflichtiger im QR-Code. Annahmen dabei:
      - Länder zur Auswahl: CH, LI, DE, AT, FR, IT.
      - Ist schon bezahlt, kommt die Rechnung mit «Bezahlt» und ohne Zahlteil.
      - Die Adresse wird mit den Kontaktdaten gelöscht (60 Tage nach dem Termin, bei offener
        Zahlung erst danach); die Betreiberin sieht sie auf ihrer Seite.
      - Jedes Absenden verschickt eine E-Mail an den Kunden; eine Begrenzung gibt es nicht
        (den Link hat nur der Kunde).
      - Für Rechnungen über CHF 400 müsste das Formular den Wohnort verlangen – nicht gebaut,
        weil es heute kein solches Angebot gibt.
    - **Unbrauchbares Konto** (Tippfehler in der IBAN, ausländische IBAN, andere Währung als
      CHF/EUR): Die Zusage geht trotzdem hinaus, ohne Rechnung und mit dem Satz «separat»; im
      Log steht eine Warnung mit der Anfragenummer. Eine Meldung an die Betreiberin fehlt noch.
    - **Über das Studio bezahlt** (`payment_route = via_studio`): keine Rechnung, nur Hinweis.
    - **TWINT/Payrexx-Link** (Empfehlung im Pflichtenheft, «optional»): nicht gebaut.
    - Die Rechnung wird beim Versand erzeugt und nirgends gespeichert. Nach einer späten Absage
      (Betrag bleibt geschuldet) wird keine neue verschickt; die aus der Zusage gilt weiter.

33. **Oberfläche für Einstellungen (neu, 2026-12-07)** – gebaut unter `/admin` (A7 teilweise,
    A8), mit diesen Annahmen:
    - **Anmeldung ohne Passwort:** Ein Link geht an die eigene Adresse der Betreiberin
      (`OPERATOR_EMAIL`), gilt 15 Minuten und funktioniert einmal; danach bleibt sie 7 Tage auf
      diesem Gerät angemeldet. Wer Zugriff auf dieses Postfach hat, kann also die Einstellungen
      ändern – **auch die IBAN auf den Rechnungen.** Das Postfach sollte mit einer
      Zwei-Faktor-Anmeldung geschützt sein. **Entscheid 2026-12-07:** vorerst so belassen;
      ein zusätzliches Passwort ist vorgemerkt (noch nicht gebaut).
    - **Einstellbar:** Sprache, Links zu AGB und Datenschutz, Zahlungsempfänger und MWST, Regeln
      (Verfügbarkeitsmodus, Vorlauf, Horizont, Reisezeit, Antwortfrist, Erinnerung,
      Stornofrist), Kalender (hinzufügen, ändern, entfernen, «Jetzt lesen», Stand der letzten
      Abfrage).
    - **Seit 2026-12-07 auch einstellbar:** Studios (Name, Adresse, ungefähre Lage mit
      Übersetzung, Öffnungszeiten je Wochentag, Zahlungsweg, Buchungsportal, Reihenfolge), Räume,
      Angebote (Name mit Übersetzung, Dauer, Preis, an/aus), Standorte (Name, aktiv/in
      Vorbereitung). Annahmen dabei:
      - Öffnungszeiten werden als Text je Tag eingegeben («8-12, 14:00–20:00»); was nicht
        eindeutig lesbar ist, wird abgelehnt, nie geraten.
      - Studio oder Raum entfernen verlangt eine Bestätigung und löscht die zugehörigen
        Kalender mit; Anfragen und Termine bleiben, zeigen das Studio bzw. den Raum aber nicht
        mehr. Die Bestätigungsseite warnt, wenn dort noch bestätigte Termine bevorstehen
        (Entscheid 2026-12-07: warnen, nicht sperren).
      - Angebote werden nie gelöscht, nur abgeschaltet; ein geänderter Preis gilt nur für neue
        Anfragen. Das Kürzel eines neuen Angebots entsteht aus dem Namen und ändert sich nicht.
      - Neue Standorte anlegen, Standort-Kürzel und Zeitzone: weiterhin nur in der Datenbank.
    - **Noch nicht einstellbar:** Aufbewahrungsfrist, E-Mail-Texte, Raster der Startzeiten.
    - Der Link oder die ID eines Kalenders wird nach dem Speichern nie mehr vollständig
      angezeigt (nur der Servername bzw. die ersten Zeichen).
    - «Abmelden» gilt für das Gerät; eine gestohlene Sitzung würde bis zu 7 Tage gelten. Alle
      Sitzungen beendet ein neues `LINK_SIGNING_SECRET`.
    - Benutzte Anmeldelinks merkt sich nur die laufende Instanz (bei einem Neustart innerhalb
      der 15 Minuten wäre ein Link nochmals benutzbar).
    - Die Übersicht (A4) ist seit 2026-12-07 gebaut (`/admin/requests`): wartet auf dich (nach
      Frist sortiert), wartet auf den Kunden, kommende Termine, noch nicht bezahlt.

34. **Meldungen bei Ausfällen (neu, 2026-12-07)** – die Betreiberin erhält eine E-Mail, wenn
    - ein **Kalender nicht lesbar** ist (kein erfolgreicher Abruf in der letzten Stunde – genau
      dann blendet auch die Verfügbarkeitsrechnung ihn aus). Geprüft wird alle 5 Minuten, nur
      mit `CALENDAR_PROVIDER=live`; je Ausfall eine Meldung, nach einer Erholung wieder neu.
      Ein neu erfasster Kalender, der noch nie gelesen werden konnte, wird sofort gemeldet.
    - eine **E-Mail endgültig aufgegeben** wurde (nach allen Wiederholungen, gut 1 Tag);
    - eine **Zusage ohne QR-Rechnung** hinausging.
      Annahmen: Die Meldungen gehen direkt an den Mail-Server, ohne Wiederholung (Kalender-Meldung
      ausgenommen: sie wird beim nächsten Lauf erneut versucht). Fällt der E-Mail-Versand ganz aus,
      kommt also auch keine Meldung an – das steht dann nur im Server-Log. Keine «wieder in
      Ordnung»-Meldung. Die Meldungen enthalten nie Kalender-Link/-ID und keine Kundendaten.

35. **Zuständigkeiten trennen (Entscheid der Betreiberin, 2026-12-07):** Buchung und Bezahlung
    sollen über klare Schnittstellen getrennt sein, damit eine andere Bezahllösung möglich ist,
    ohne den Buchungsteil umzubauen. Die QR-Rechnung bleibt.
    - **Umgesetzt:** Der Buchungsteil kennt nur noch die Schnittstelle «Bezahlung»
      (`payment/method.ts`); die QR-Rechnung ist eine Umsetzung dahinter und wird an einer
      einzigen Stelle gewählt. Eine Lint-Regel verhindert, dass der Buchungsteil wieder direkt
      auf die QR-Rechnung zugreift; Tests fahren ihn mit einer zweiten, erfundenen Methode.
    - **Nachgezogen nach Einwand der Betreiberin («das sind doch alles Angaben der
      Bezahlung»):** Auch die Daten sind getrennt. Der Bezahlteil führt selbst, was offen und was
      bezahlt ist, und die Rechnungsadresse (Tabelle `payments`); die Anfrage trägt nichts mehr
      davon. Der Buchungsteil meldet nur «Termin bestätigt» bzw. «abgesagt, nichts geschuldet»
      und fragt «ist noch etwas offen?» (Löschfristen) und «wurde bezahlt?» (Hinweis auf
      Rückerstattung).
    - **Beim Buchungsteil bleiben:** der vereinbarte Preis der Anfrage und die Stornoregel
      (wann ein abgesagter Termin geschuldet bleibt).
    - **Auch die Einstellungen sind verschoben (2026-12-07):** Konto, MWST und «welches Studio
      kassiert selbst» liegen in einer eigenen Ablage des Bezahlteils. «Wer kassiert» wird neu
      im Abschnitt «Bezahlung» der Einstellungen angekreuzt, nicht mehr beim Studio.
    - Kleine Verhaltensänderung: Die Löschfrist einer zu spät abgesagten Anfrage zählt ab der
      Absage, auch wenn erst viel später bezahlt wird (vorher: ab der Zahlung).
    - **Preise an zwei Orten – entschieden (2026-12-07):** Angebote und Preise stehen auch
      auf der Webseite und werden dort von Hand gepflegt; die Webseite liest sie **nicht** aus
      dem Buchungssystem. Massgeblich für Anfrage und Rechnung ist der Preis im Buchungssystem;
      beide Orte sind bei einer Preisänderung von Hand nachzuführen.
    - **Buchhaltung:** halbautomatisch mit einer Buchhaltungssoftware ohne API. Das
      Buchungssystem übernimmt keine Buchhaltung: keine fortlaufenden Rechnungsnummern (die
      Anfragenummer dient als Rechnungsnummer), keine Gutschriften, keine Umsatzlisten, kein
      Archiv der Rechnungen. Ob eine Export-Datei für die Buchhaltung gewünscht ist, ist offen.

36. **Pflichtenheft nachgeführt (2026-12-07, Doc-Revision 159):** Alle Entscheide dieses Tages
    stehen jetzt im Pflichtenheft (betroffene Abschnitte angepasst, neuer Abschnitt 16
    «Entscheide während der Umsetzung»). Dabei sind drei Stellen aufgefallen, an denen das
    ursprüngliche Pflichtenheft etwas verlangte, das nicht gebaut ist; das Pflichtenheft
    beschreibt jetzt den gebauten Stand:
    - **Geplante Stunden (Serien) lassen sich nicht als bestätigte Termine eintragen.** Das
      Pflichtenheft sah vor, dass die Betreiberin direkt vereinbarte Serientermine «als bestätigt
      einträgt». Dafür gibt es keine Oberfläche. Vorerst: im «Blockiert»-Kalender eintragen –
      dann aber **ohne Reisezeit-Puffer** (vgl. Frage 4), die Reisezeit ist mitzublockieren.
      **Entschieden und gebaut (2026-12-07):** siehe Frage 37.
    - **Das System schreibt nichts in den Kalender der Betreiberin.** Ursprünglich war ein
      provisorischer Eintrag bei der Anfrage und ein definitiver bei der Bestätigung vorgesehen.
      Bestätigte Termine führt das System selbst; die Betreiberin sieht sie in der Übersicht
      und über den Kalendereintrag (.ics), den nur der Kunde erhält. **Entschieden und gebaut
      (2026-12-07):** statt einer .ics an die Betreiberin ein Kalender zum Abonnieren, siehe
      Frage 37.
    - **Google Calendar über ein Dienstkonto, nur lesend** statt Anmeldung mit dem eigenen
      Google-Konto (OAuth) mit Schreibrecht.

37. **Für einen Kunden buchen und Termine als Kalender (Wunsch der Betreiberin, 2026-12-07):**
    Beides gebaut. Die Betreiberin will Serien weiterhin mit dem Kunden absprechen; das Buchen
    im Namen eines Kunden ist allgemein gedacht (z. B. nach einem Telefonat). Sie erfasst einen
    solchen Termin zweimal: im System des Studios und hier.
    - **Annahmen beim Buchen:**
      - Der Termin ist sofort bestätigt; der Kunde erhält nur die Zusage (keine
        Eingangsbestätigung, keine Frist). Eine E-Mail-Adresse ist deshalb Pflicht, Telefon
        freiwillig. Die Notiz sieht nur die Betreiberin.
      - **Ohne Vorlauf von 24 h** (er dient nur der Zeit zum Bestätigen); alles andere wie im
        Formular: eigene Verfügbarkeit, freie Räume, Reisezeit, Horizont.
      - Auch Angebote, die im Formular nicht buchbar sind, lassen sich so buchen – z. B. ein
        eigenes Angebot «Geplante Stunde» mit dem Serienpreis.
      - Beim Speichern werden die Kalender nicht nochmals gelesen (der Raum ist dann im
        Studio schon gebucht und erschiene als belegt). Geprüft wird nur gegen eigene
        bestätigte Termine samt Reisezeit. Die Liste der freien Zeiten ist damit eine Hilfe,
        keine harte Schranke.
      - Für den Kunden gelten die normalen Regeln: Absage über seinen Link, kostenlos bis
        24 h vorher – bei einem kurzfristig gebuchten Termin also von Anfang an nicht mehr
        kostenlos. **Bestätigt von der Betreiberin (2026-12-07): so gewollt.**
      - **Serien:** gebaut, siehe Frage 38.
    - **Annahmen beim Kalender-Feed:**
      - Nur bestätigte Termine (30 Tage zurück und alle künftigen), keine offenen Anfragen.
      - Inhalt: Name des Kunden, Angebot, Studio mit Adresse, Raum, Anfragenummer. Keine
        E-Mail, kein Telefon, kein Link auf die Seite der Anfrage. Abonniert die Betreiberin
        den Feed in Google Calendar, liest Google die Namen der Kunden (Google ist in der
        Datenschutzerklärung als Auftragsbearbeiter zu nennen, Pflichtenheft Abschnitt 12).
      - Die Adresse ist geheim und läuft nicht ab; «Neue Adresse» oder «Ausschalten» macht
        sie ungültig. Wie schnell eine Änderung erscheint, bestimmt die Kalender-App (Google
        Calendar: teils viele Stunden; Apple Kalender: einstellbar).
      - Der Feed darf nicht als «Blockiert»-Kalender eingetragen werden: Die Termine wären
        doppelt gezählt, und Einträge dort haben keinen Reisezeit-Puffer.

38. **Serien (Entscheide der Betreiberin, 2026-12-07) – gebaut:** Mehrere Zeiten auf einmal
    ankreuzen (keine Wiederholungsregel), **eine Rechnung über die ganze Serie, keine
    Rückvergütung, bei Absage nur Terminverschiebung.**
    - **Von der Betreiberin noch zu erledigen:** Diese Regel muss gleich in den **AGB** und auf
      der **Webseite** stehen (keine Rückerstattung, Verschiebung bei Absage bis 7 Tage vorher,
      danach Verfall).
    - **Annahmen:**
      - Absage durch den Kunden mindestens 7 Tage vorher (einstellbar): Termin ist nachzuholen.
        Später: Termin **verfällt** (so im Pflichtenheft: «werden verrechnet, ausser …
        mindestens 7 Tage vorher abgesagt»). Absage durch die Betreiberin: immer nachzuholen.
        **Bestätigt von der Betreiberin (2026-12-07):** Bei Absage weniger als 7 Tage vorher
        verfällt der Termin ersatzlos – das ist der Nachteil, den man mit dem günstigeren
        Serienpreis in Kauf nimmt.
      - Ab zwei Terminen ist es eine Serie; die Untergrenze «ab 6» aus dem Pflichtenheft wird
        nicht erzwungen. Höchstens 30 Termine auf einmal. Alle Termine haben dasselbe Angebot;
        Preis = Anzahl × Preis des Angebots (kein Serienrabatt – dafür ein eigenes Angebot
        anlegen). **Bestätigt (2026-12-07).**
      - Alles oder nichts: Kann ein Termin nicht gebucht werden, wird keiner gebucht.
      - Den Ersatztermin bucht die Betreiberin (nach Absprache), der Kunde kann ihn nicht
        selbst wählen. Er wird nicht nochmals verrechnet und kann seinerseits abgesagt werden
        (gleiche Regeln). Eine Frist, bis wann nachgeholt sein muss, gibt es nicht.
      - «Bezahlt» und die Rechnung mit Adresse gelten für die ganze Serie. Eine bezahlte Serie
        bleibt bezahlt, auch wenn alle Termine abgesagt werden – eine Rückerstattung im
        Einzelfall macht die Betreiberin von Hand, das System weist nicht darauf hin.
      - Kassiert das Studio selbst, gibt es wie bisher keine Rechnung von hier.
      - Aufbewahrung: Die Kontaktdaten bleiben an der ersten Anfrage der Serie, solange die
        Zahlung offen ist; bei den übrigen Terminen werden sie wie üblich 60 Tage nach dem
        jeweiligen Termin entfernt. Ein Ersatztermin lässt sich nur buchen, solange die erste
        Anfrage ihre Kontaktdaten noch hat.
    - **Hinweise beim direkten Buchen** (Wunsch der Betreiberin): Auf der Seite steht, dass die
      Liste der freien Zeiten eine Hilfe ist und dass die Zusage auch hinausgeht, wenn der Raum
      im Studio nicht gebucht wurde.
    - **Lokale Entwicklung mit ddev** (die Webseite läuft dort): `.ddev/config.yaml` angelegt,
      aber **nie gestartet**. `docker-compose.yml` bleibt, bis ddev bei der Betreiberin einmal
      lief; danach entfernen.

## Annahmen bei Alternativen und Storno

- **Vorschlagen:** Die Betreiberin wählt auf ihrer Seite 1–3 Zeiten aus den jetzt anfragbaren
  Zeiten des gleichen Angebots, wochenweise blätterbar, an allen aktiven Standorten (welche
  Standorte der Kunde im Formular gewählt hatte, wird nicht gespeichert). Die ursprünglich
  angefragte Zeit ist damit vom Tisch.
- **Frist:** Der Kunde hat ab dem Vorschlag die Antwortfrist (24 h); danach verfällt die Anfrage
  mit der üblichen «verfallen»-E-Mail.
- **Annehmen:** Die gewählte Zeit wird nochmals geprüft (Kalender und bestätigte Termine). Ist
  sie inzwischen weg, sieht der Kunde das sofort und kann eine andere wählen. «Keine davon passt
  mir» zieht die Anfrage zurück.
- **Storno durch den Kunden:** bis 24 h vor dem Termin kostenlos, danach bleibt der volle Betrag
  geschuldet. Die Seite sagt vor dem Absagen, was gilt. Massgeblich sind echte Stunden.
- **Storno durch die Betreiberin:** jederzeit bis zum Terminbeginn, für den Kunden immer
  kostenlos; ihre Nachricht (z. B. ein Ersatztermin) steht in der E-Mail an den Kunden.
- **Nach dem Storno** ist die Zeit wieder anfragbar. Die Studiobuchung storniert die
  Betreiberin selbst; die E-Mail an sie erinnert daran.
- **Zahlungsstatus:** rechtzeitig storniert und noch nicht bezahlt ⇒ nichts mehr geschuldet;
  bereits bezahlt ⇒ bleibt «bezahlt» mit Hinweis «bitte zurückerstatten»; zu spät storniert ⇒
  bleibt «offen», und die Kontaktdaten bleiben bis zur Zahlung erhalten (vgl. Frage 23).
- **Adresse:** Die Seite des Kunden zeigt Studio und Adresse nur bei bestätigtem Termin (K8).
- **Öffnen eines Links ändert nichts**, auch beim Kunden: erst der Knopf.

## Annahmen im Formular

- **Sprache:** gibt die einbettende Seite vor; Englisch ohne Angabe. Wechselt die Seite die
  Sprache, wechselt das Formular mit und lädt die übersetzten Namen neu.
- **Drei Schritte:** Angebot und Standort (alle Standorte vorgewählt) → freie Zeiten → Angaben.
  Ein Klick auf eine Zeit führt direkt zu den Angaben.
- **Freie Zeiten** je Tag, nächster Tag zuoberst (K3), innerhalb des Tages nach Ort gruppiert mit
  der ungefähren Lage (K8). Zuerst drei Tage, weitere auf Knopfdruck.
- **Zeit nicht mehr frei beim Absenden:** zurück zur Zeitauswahl mit Hinweis; die Angaben bleiben.
- **Hinweis vor dem Absenden (K5):** «Das ist eine Anfrage, noch keine Buchung», Antwortfrist und
  dass die Zeit erst mit der Bestätigung reserviert ist.
- **Nach dem Absenden** zeigt das Formular Anfragenummer und Antwortfrist, keine Adresse.

## Annahmen bei den E-Mails

- **Sprache:** E-Mails an den Kunden in der Sprache seines Formulars; die Benachrichtigung in
  der Sprache der Betreiberin, mit Hinweis auf die Sprache des Kunden.
- **Wer was erhält:** Kunde: Eingangsbestätigung, Zusage, Absage, «verfallen». Betreiberin:
  Benachrichtigung bei neuer Anfrage. Antworten gehen jeweils an die andere Seite (Reply-To).
- **Vor der Zusage** nennt keine E-Mail an den Kunden Studio oder Adresse, nur Standort und Lage
  (K8). Die Zusage nennt Studio und Adresse; fehlt die Adresse, steht «teile ich separat mit».
- **Die Nachricht beim Ablehnen geht an den Kunden** (steht in der Absage) und ins Protokoll.
- **Eingangsbestätigung:** sagt ausdrücklich, dass die Zeit bis zur Bestätigung nicht reserviert
  ist (bzw. «vorgemerkt», falls Anfragen laut Einstellung blockieren).
- **Öffnen eines Links ändert nichts.** Erst der Knopf auf der Seite bestätigt oder lehnt ab –
  sonst könnten Virenscanner und Vorschauen von E-Mail-Programmen Anfragen bestätigen.
- **Reine Text-E-Mails**, Versand über SMTP. Bei doppeltem Absenden gibt es keine zweite E-Mail.
- **Nach dem Löschen der Kontaktdaten** (Frage 23) wird an diese Person nichts mehr verschickt.

## Annahmen beim Absenden und Bestätigen

- **Anfragbar ist nur, was jetzt angeboten würde:** Beim Absenden wird der Slot aus aktuellen
  Kalendern und Terminen neu berechnet (inkl. Vorlauf, Raster, Dauer). Ist ein Kalender gerade
  nicht lesbar, wird die Anfrage abgelehnt (409), nicht auf Verdacht angenommen.
- **Gespeichert wird** das zum Zeitpunkt der Anfrage vorgesehene Studio samt Raum, Dauer und Preis
  des Angebots sowie die Antwortfrist (`request_expiry_hours`, Standard 24 h). Zahlungsstatus
  «offen», ausser das Studio rechnet selbst ab.
- **Doppeltes Absenden:** Dieselbe E-Mail-Adresse (ohne Gross-/Kleinschreibung) für denselben
  Termin und dasselbe Angebot ergibt keine zweite Anfrage; die bestehende wird zurückgegeben.
- **Bestätigen liest die Kalender nicht erneut:** Geprüft werden nur die eigenen bestätigten
  Termine inkl. Reisezeit. Der Raum-Kalender zeigt den Raum nach der eigenen Studiobuchung ja
  bereits als belegt. Ein «Blockiert»-Eintrag, der nach der Anfrage dazukam, verhindert das
  Bestätigen also nicht.
- **Nicht bestätigbar** sind Anfragen nach Ablauf der Antwortfrist oder nach dem Terminbeginn.
- **Abgelaufen** wird alle 5 Minuten geprüft (im laufenden API-Prozess).
- **Die Antwort an den Kunden** enthält Anfragenummer, Zeit, Standort, Angebot und Antwortfrist,
  nie Studio, Adresse oder interne IDs (K8). Die Anfragenummer ist zufällig (z. B. `A-7K3M9Q`).
- **Spamschutz (K7):** verstecktes Feld `website` (ausgefüllt ⇒ Antwort wie Erfolg, nichts
  gespeichert) und Rate-Limit. Einzeilige Felder dürfen keine Zeilenumbrüche enthalten.

## Annahmen in der Kalender-Anbindung

Für iCal-Feeds und Google Calendar gleich umgesetzt (`apps/api/src/calendar/events.ts`) und mit
Tests belegt. Grundsatz: Jeder Zweifelsfall führt zu weniger Slots. Die Tabelle zeigt das Verhalten
ohne Einstellung; die Zeilen «frei», vorläufig, ganztägig und abgelehnt lassen sich je Kalender
umstellen (`count_free_marked`, `count_tentative`, `count_all_day`, `count_declined`; leer =
Verhalten laut Tabelle). Ein Termin mit mehreren dieser Eigenschaften zählt nur, wenn alle zählen.
Eine Änderung wirkt nach Ablauf des Zwischenspeichers (2 min). Umstellen vorerst nur in der DB.

| Termin                             | Belegungs-Feed, «Blockiert» (nimmt Zeit weg) | «Verfügbar», Freigabefenster (gibt Zeit frei) |
| ---------------------------------- | -------------------------------------------- | --------------------------------------------- |
| abgesagt (`STATUS:CANCELLED`)      | zählt nicht                                  | zählt nicht                                   |
| «frei» (`TRANSP:TRANSPARENT`)      | blockiert trotzdem                           | zählt nicht                                   |
| vorläufig (`STATUS:TENTATIVE`)     | blockiert                                    | zählt nicht                                   |
| ganztägig                          | blockiert den ganzen Tag (00:00–24:00 lokal) | zählt nicht                                   |
| abgelehnte Einladung (nur Google)  | blockiert trotzdem                           | zählt nicht                                   |
| ohne Dauer (Start = Ende)          | zählt nicht                                  | zählt nicht                                   |
| Google «Arbeitsort» (Büro/Zuhause) | zählt nicht                                  | zählt nicht                                   |

- **«Floating» Zeiten** (ohne Zeitzone) und ganztägige Daten werden als Europe/Zurich gelesen.
  Zeiten mit `TZID` gelten in dieser Zone, auch wenn sie nicht Europe/Zurich ist.
- **Serientermine** behalten ihre Uhrzeit über die Zeitumstellung (09:00 bleibt 09:00). Ausnahmen
  (`EXDATE`), verschobene und abgesagte Einzeltermine (`RECURRENCE-ID`) werden berücksichtigt;
  ein verschobener Einzeltermin gilt nur an seiner neuen Zeit.
- **Nicht unterstützt und deshalb als «Feed unlesbar» behandelt** (Raum gilt als belegt): Änderungen
  «dieser und alle folgenden» per `RECURRENCE-ID;RANGE=THISANDFUTURE`, unbekannte Zeitzonen-Namen
  ohne `VTIMEZONE`, Serien mit mehr als 50 000 Wiederholungen. Google exportiert nichts davon.
- **Unlesbarer Feed:** HTTP-Fehler, Zeitüberschreitung, HTML statt Kalender, Termin ohne Start
  oder ein Fehler auf einer späteren Google-Seite verwerfen den ganzen Abruf; es gibt nie einen
  halben Stand.
- **Letzter guter Stand:** Bei einem Fehler wird der zuletzt gelesene Stand mit seinem
  ursprünglichen Abrufzeitpunkt weiterverwendet, höchstens bis zur maximalen Feed-Dauer (1 h).
  Ein neuer Versuch folgt frühestens nach der Cache-Dauer (2 min).
- **Ohne Google-Zugangsdaten** gelten bei `CALENDAR_PROVIDER=live` alle Google-Quellen als
  unerreichbar; iCal-Feeds funktionieren weiter.
- **Fehlertexte** in `last_sync_error` und im Log enthalten nie den iCal-Link oder die Kalender-ID.

## Annahmen in der Verfügbarkeitslogik

- **Modus «immer verfügbar, ausser wenn blockiert»** (`unless_blocked`): Anfragbar ist jede Zeit,
  in der ein Raum frei ist (also innerhalb der Öffnungszeiten), abzüglich Blockierungen und
  bestätigter Termine. «Verfügbar»-Kalender werden in diesem Modus nicht gelesen. Ein
  veralteter «Blockiert»-Kalender führt weiterhin zu gar keinen Slots.
- **Ohne Standort-Zuordnung gilt «wer zuerst anfragt»:** Dieselbe Zeit ist an allen Standorten
  anfragbar; die erste **bestätigte** Anfrage sperrt die Zeit am anderen Standort samt
  Reisezeit-Puffer (siehe Frage 19).
- **Zu beobachten:** Einträge in «Blockiert»-Kalendern haben keinen Ort und damit keinen
  Reisezeit-Puffer (vgl. Frage 4); die Reisezeit muss vorerst mitblockiert werden.

- **Vorlauf und Horizont** beziehen sich auf den Slot-Start und sind exakte Zeitspannen: frühester
  Start = jetzt + 24 h, spätester Start = jetzt + 42 Tage (jeweils inklusive), nicht «ab morgen
  00:00».
- **Reisezeit-Puffer** gilt vor und nach jedem bestätigten Termin an einem anderen Standort (für
  offene Anfragen nur, wenn sie laut Einstellung blockieren, siehe Frage 19). Am gleichen Standort dürfen Termine direkt aneinander anschliessen.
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
