> Quelle: Claude Doc «Pflichtenheft Buchungssystem Studio-Termine» (https://claude.ai/code/artifact/97b94ae3-da1d-4866-905f-ba49fbc919d3), Stand 2026-12-07 (Revision 168); das Doc ist massgeblich.
> Markdown-Export: Das eingebettete Statusmodell-Diagramm in Abschnitt 6 fehlt im Export (nur Platzhalter).

# Pflichtenheft Buchungssystem Studio-Termine

Sep 25, 2026 · @D

## 1. Ausgangslage und Zielsetzung

Kunden sollen über ein einfaches Webformular in zwei Städten einen Termin anfragen können, der nur Zeiten anbietet, in denen sowohl ich verfügbar bin als auch mindestens ein Studio am Standort frei ist.

Ich miete mich stundenweise in Studios ein. Diese verwenden unterschiedliche Buchungssysteme (PTminder, Kenko). Heute muss ich die Verfügbarkeiten manuell abgleichen.

Ziele:

- Kunden sehen nur realistisch buchbare Zeiten pro Standort.
- Ich pflege meine eigene Verfügbarkeit mit möglichst wenig Aufwand (bevorzugt in Google Calendar).
- Eine Anfrage ist in unter 1 Minute abgeschickt.
- Keine Zusage an Kunden, bevor der Studio-Slot tatsächlich reserviert ist.

## 2. Geltungsbereich und Abgrenzung

Die erste Version (Lean Start) ist ein Anfragesystem mit manueller Bestätigung: Das System liest Kalender nur, schreibt nie in die Studio-Systeme.

**Im Umfang (Lean Start):**

- Verfügbarkeitsberechnung pro Standort aus Studio-Belegungen und eigener Verfügbarkeit
- Anfrageformular für Kunden
- Benachrichtigung an mich, Bestätigen/Ablehnen/Alternative per Klick
- Automatische E-Mails an Kunden
- Sperrung der Zeit mit der Bestätigung (offene Anfragen blockieren nicht)

**Nicht im Umfang (später oder nie):**

- Automatische Buchung in PTminder oder Kenko
- Sofortbuchung ohne Bestätigung
- Kundenkonten mit Login oder separater Kundenstamm
- Mehrere Trainer oder Mitarbeitende
- Vormerkliste für Standorte in Vorbereitung (wieder relevant, falls weitere Standorte, z. B. innerhalb Zürichs, dazukommen)
- Serienanfrage für geplante Stunden im Formular (im Lean Start direkt vereinbart)
- Datenhaltung ausserhalb von Google bzw. Ende-zu-Ende-Verschlüsselung (wichtig, aber später; Anhang A.1)

## 3. Rollen und Akteure

| Rolle | Beschreibung | Interaktion mit dem System |
| --- | --- | --- |
| Kunde | Person, die einen Termin anfragt | Formular ausfüllen, E-Mails erhalten, ggf. Alternative annehmen |
| Betreiber (ich) | Einziger Admin | Verfügbarkeit pflegen, Anfragen bearbeiten, Studio manuell buchen |
| Studiobetreiber | Vermieter der Studios | Stellt Kalender-Feed bereit, hat keinen Zugriff aufs System |
| PTminder / Kenko | Buchungssysteme der Studios | Liefern Belegungen per Google-Sync oder iCal |
| Google Calendar | Zentrale Kalenderquelle | Eigene Verfügbarkeit, Studio-Feeds |

## 4. Datenmodell

Die zentrale Einheit ist der Standort: Jedes Studio gehört zu genau einem Standort, und Anfragen beziehen sich immer auf einen Standort. Ein Studio kann mehrere Räume haben (z. B. in Zug); gebucht wird immer ein konkreter Raum.

| Objekt | Wichtigste Felder | Bemerkung |
| --- | --- | --- |
| Standort | Name, Stadt, Zeitzone, Status (aktiv / in Vorbereitung) | Zum Start: Zug und Zürich aktiv |
| Studio | Name, Standort, Adresse, Lagebeschreibung (Quartier, Distanz zum Bahnhof), Buchungssystem, Priorität, Preis pro Stunde, Öffnungszeiten (der Zahlungsweg direkt / über Studio steht in den Einstellungen der Bezahlung) | Priorität entscheidet, welches Studio bei mehreren freien gewählt wird; innerhalb des Studios die Raum-Priorität |
| Raum | Name, Studio, Priorität, ggf. Ausstattung | Jeder Raum hat eine eigene Kalenderquelle; ein Studio ist frei, wenn mindestens einer seiner Räume frei ist |
| Kalenderquelle | Raum, Typ (Google-Kalender, iCal-URL), Semantik (Belegung oder Freigabefenster) | Semantik bestimmt, ob Termine «belegt» oder «frei» bedeuten |
| Eigene Verfügbarkeit | Google-Kalender «Verfügbar» und «Blockiert», Standort-Zuordnung | Zuordnung z. B. über Kalender pro Standort oder Stichwort im Titel |
| Anfrage | Kunde (Name, E-Mail, Telefon), Standort, Angebot, Start, Dauer, Status, zugewiesenes Studio und Raum, Nachricht, Zeitstempel, vereinbarter Betrag (Zahlungsstatus und Rechnungsadresse führt der Bezahlteil getrennt) | Kein separater Kundenstamm: Kontaktdaten gehören zur Anfrage. Statusmodell in Abschnitt 6 |
| Angebot | Name, Dauer, Preis, buchbar im Lean Start (ja/nein) | Lean Start: Assessment 90 Min. / CHF 180, Einzelstunde 60 Min. / CHF 140 (Startpreis bis März 2027). Geplante Stunden (Serie ab 6 × 60 Min.) werden direkt vereinbart, nicht über das Formular (Abschnitt 6). Trainingsgruppe später |

## 5. Verfügbarkeitslogik

Ein Slot ist an Standort X anfragbar, wenn ich dort verfügbar bin und mindestens ein Studio am Standort frei ist.

```latex
\text{Anfragbar}(X) = \big(\text{Verfügbar}(X) \setminus \text{Blockiert}\big) \cap \bigcup_{s \in X} \text{Frei}(s) \setminus \text{Bestätigte Termine}
```

**Regeln:**

1. **Freie Zeit eines Studios:** wird pro Raum berechnet (bei Belegungs-Feeds = Öffnungszeiten minus Belegungen; bei Freigabefenster-Feeds = die Fenster selbst). Ein Studio ist frei, wenn mindestens ein Raum frei ist.
2. **Rangfolge eigener Ebenen:** Blockierung gewinnt immer gegen Freigabe.
3. **Standort-Exklusivität:** Zwischen Terminen an verschiedenen Standorten liegt ein Reisezeit-Puffer, der im System als Einstellung festgelegt wird (Standard: 2 h); am selben Tag sind beide Standorte möglich.
4. **Puffer:** Im Lean Start kein Puffer für Auf- und Abbau zwischen Terminen; bei Bedarf später ergänzbar.
5. **Mindestvorlauf:** Slots frühestens 24 h in der Zukunft (wegen manueller Bestätigung).
6. **Buchungshorizont:** maximal 6 Wochen im Voraus.
7. **Slot-Raster:** Startzeiten zur vollen oder halben Stunde; Dauer ergibt sich aus dem Angebot (Assessment 90 Min., Einzelstunde 60 Min.).
8. **Fehlende Daten:** Ist ein Studio-Feed nicht aktuell (älter als 1 h) oder nicht erreichbar, gilt das Studio als belegt. Lieber keine Slots als falsche.

**Offene Anfragen:** Eine offene Anfrage sperrt ihre Zeit nicht. Erst die Bestätigung sperrt sie, mehrere Anfragen für dieselbe Zeit sind möglich. Als Einstellung lässt sich umschalten, dass schon die Anfrage die Zeit bis zur Ablauffrist hält.

**Eigene Verfügbarkeit:** Als Einstellung wählbar: nur in den Fenstern der «Verfügbar»-Kalender (Standard) oder immer, ausser wenn ein «Blockiert»-Kalender einen Eintrag hat. Ein «Verfügbar»-Kalender ohne Standort gilt für alle Standorte.

## 6. Buchungsprozess und Statusmodell

Jede Anfrage durchläuft ein festes Statusmodell; der Kunde erhält eine Zusage erst, wenn ich das Studio im jeweiligen System gebucht habe.

&#91;embedded content: Statusmodell einer Anfrage · 6 Zustände\]

**Ablauf im Normalfall:**

1. Kunde wählt Standort, Datum, Zeit und sendet die Anfrage.
2. System speichert die Anfrage und merkt das vorgesehene Studio vor. Die Zeit bleibt für weitere Anfragen offen, bis ich bestätige; in meinen Kalender schreibt das System nichts.
3. Ich erhalte eine Benachrichtigung und buche das Studio manuell in PTminder bzw. Kenko.
4. Ich bestätige per Klick; der Kunde erhält die Zusage mit Kalendereintrag (.ics) und Rechnung, und die Zeit ist ab jetzt gesperrt.

**Regeln:**

- **Ablauffrist:** Unbearbeitete Anfragen verfallen nach 24 h automatisch; 4 h vorher erhalte ich eine Erinnerung.
- **Alternative:** Ist das Studio nicht mehr frei, schlage ich 1–3 andere Slots vor; der Kunde nimmt per Link an. Ohne Antwort innert 24 h verfällt der Vorschlag. Die Annahme bestätigt den Termin nicht automatisch: Die Anfrage ist für die neue Zeit wieder offen, ich buche das Studio und bestätige. Solange der Kunde nicht geantwortet hat, kann ich Vorschläge ersetzen oder zurückziehen.
- **Storno:** Eine bestätigte Buchung kann storniert werden; die Studiobuchung muss ich manuell stornieren (siehe Abschnitt 11).
- **Geplante Stunden:** Eine Serie ab 6 Stunden à 60 Min. vereinbare ich nach dem Assessment direkt mit dem Kunden, nicht über das Formular. Ich buche die Studios manuell. Die Termine erfasse ich danach im System gemeinsam als Serie im Namen des Kunden: eine Zusage mit allen Terminen und eine Rechnung über die ganze Serie; jeder Termin sperrt seine Zeit und hat einen eigenen Link zum Absagen. Bezahlt wird pro Serie per QR-Rechnung oder TWINT.

**Rückzug durch den Kunden:** Der Kunde kann eine offene Anfrage über den Link in seiner Eingangsbestätigung selbst zurückziehen.

## 7. Kundenseite: Anfrageformular

Das Formular führt in maximal drei Schritten zur abgeschickten Anfrage und funktioniert vollständig auf dem Smartphone.

| Nr. | Anforderung | Priorität |
| --- | --- | --- |
| K1 | Standort wählen per Checkbox (Zug, Zürich oder beide); bei beiden erscheinen die Slots gemeinsam, jeder mit Standortangabe | Muss |
| K2 | Angebot wählen: Assessment (90 Min., CHF 180) oder Einzelstunde (60 Min., CHF 140); Dauer und Preis ergeben sich daraus | Muss |
| K3 | Kalenderansicht mit nur anfragbaren Slots (Abschnitt 5), nächste freie Termine zuoberst | Muss |
| K4 | Kontaktdaten: Name, E-Mail, Telefon; optional Nachricht | Muss |
| K5 | Hinweis, dass es sich um eine Anfrage handelt, mit Antwortfrist | Muss |
| K6 | Einwilligung Datenschutz, Link zu AGB und Stornobedingungen | Muss |
| K7 | Spamschutz ohne Captcha-Hürde (z. B. Honeypot, Rate-Limit) | Muss |
| K8 | Studio-Adresse wird erst in der Zusage genannt; vorher zeigt jeder Slot die ungefähre Lage (Quartier bzw. Kreis und Gehdistanz zum nächsten Bahnhof) | Soll |
| K9 | Einbettbar in die bestehende Webseite: fügt sich optisch ein (Schrift, Farben), passt seine Höhe automatisch an, kein Scrollen im Scrollen. Technik offen (z. B. Web Component) | Soll |
| K10 | Mehrsprachigkeit: Englisch als Standard, Deutsch als erste Erweiterung (Du-Form); gilt für Formular, E-Mails und Seiten | Muss |

## 8. Admin-Funktionen

Ich bearbeite eine Anfrage direkt aus der Benachrichtigung heraus, ohne Login in ein separates Backend.

Einstellungen, Kalender, Studios, Angebote und die Übersicht der Anfragen liegen auf eigenen Seiten. Dort melde ich mich ohne Passwort an: mit einem Link, der an meine E-Mail-Adresse geht, 15 Minuten gilt und einmal funktioniert. Dort kann ich auch selbst im Namen eines Kunden einen freien Termin buchen (er ist sofort bestätigt, der Kunde erhält die Zusage) und die Adresse erstellen, unter der ich meine bestätigten Termine als Kalender abonniere.

| Nr. | Anforderung | Priorität |
| --- | --- | --- |
| A1 | Sofortige Benachrichtigung bei neuer Anfrage (E-Mail, optional Push) mit Standort, Zeit, vorgesehenem Studio und Link zum Studio-Buchungsportal | Muss |
| A2 | Aktionen per Link: Bestätigen, Ablehnen (mit optionalem Grund), Alternative vorschlagen | Muss |
| A3 | Bei «Alternative»: Auswahl aus aktuell anfragbaren Slots | Muss |
| A4 | Übersicht aller offenen und kommenden Anfragen, sortiert nach Ablauffrist | Soll |
| A5 | Studio beim Bestätigen ändern können (z. B. anderes Studio am gleichen Standort) | Soll |
| A6 | Erinnerung an mich, wenn eine Anfrage in 4 h abläuft | Soll |
| A7 | Pflege von Studios, Kalenderquellen und Regeln (Puffer, Reisezeit zwischen Standorten, Vorlauf) über eine einfache Konfiguration | Muss |
| A8 | Anzeige des Sync-Status pro Studio-Feed (letzte Aktualisierung) | Soll |

## 9. Schnittstellen

Alle Schnittstellen sind im Lean Start rein lesend, auch Google Calendar; bestätigte Termine führt das System selbst.

| System | Richtung | Mechanismus | Aktualität | Voraussetzung |
| --- | --- | --- | --- | --- |
| [PTminder](https://help.ptminder.com/en/articles/1858179-google-calendar-sync-integration) | Studio → Google | Google-Calendar-Sync-Add-on (einseitig) oder abonnierbare Kalender-URL | Sync alle 5 Min. | Studio richtet Sync für einen Raum-/Trainer-Kalender ein und teilt ihn mit mir |
| [Kenko](https://bookee.portal.trainn.co/videos/Fgxs2DpXMMM-how-to-connect-your-staff-s-google-calendar-with-kenko) | Studio → Google | Google-Calendar-Sync pro Staff-Mitglied (einseitig) | automatisch bei Änderungen | Studio legt Raum bzw. mich als Staff an und verbindet einen Google-Kalender |
| Google Calendar | lesen | Google Calendar API (Events) über ein Dienstkonto mit Leserecht; iCal-Links als Alternative | Echtzeit | Google-Konto mit API-Projekt; Kalender für das Dienstkonto freigegeben |

**Anforderungen an die Integration:**

- Pro Kalenderquelle ist festgelegt, ob Termine «belegt» oder «Freigabefenster» bedeuten (Abschnitt 4).
- Das System erkennt veraltete Feeds und behandelt das Studio dann als belegt (Abschnitt 5, Regel 8).
- Studio-Kalender werden nur gelesen, nie beschrieben.
- Ob die Studios den Sync für mich einrichten, ist vorab mit jedem Studio zu klären (Abschnitt 15).

Kalenderquelle ist Google Calendar; eine Hybridvariante mit CalDAV für eigene Daten bleibt optional. Der Vergleich mit Proton Calendar und EteSync steht im Anhang A.1.

## 10. Kommunikation mit Kunden

Jeder Statuswechsel löst genau eine E-Mail an den Kunden aus; die Texte stehen je Sprache fest im System (Englisch und Deutsch) und sind noch nicht als Vorlagen pflegbar.

| Auslöser | Nachricht | Inhalt |
| --- | --- | --- |
| Anfrage eingegangen | Eingangsbestätigung | Zusammenfassung, Hinweis «noch nicht bestätigt», Antwort innert 24 h |
| Bestätigt | Zusage | Datum, Zeit, Studio-Adresse, Kalendereinladung (.ics), Storno-Link, QR-Rechnung (PDF) |
| Alternative vorgeschlagen | Vorschlag | 1–3 Slots, Annahme per Klick, Frist |
| Abgelehnt | Absage | Freundlicher Text, Link zu neuer Anfrage |
| Abgelaufen | Info | Anfrage verfallen, Link zu neuer Anfrage |
| 24 h vor Termin | Erinnerung (optional, im Lean Start nicht nötig) | Zeit, Adresse, Anfahrt |
| Storniert | Stornobestätigung | Bestätigung, ggf. Hinweis zu Kosten |

SMS- oder WhatsApp-Benachrichtigungen sind im Lean Start nicht vorgesehen.

## 11. Zahlung und Stornierung

Bezahlt wird erst nach der Zusage; der Zahlungsweg ist grundsätzlich direkt an mich (QR-Rechnung oder TWINT); «über Studio» nur als Ausnahme, falls ein Studio das verlangt. Ein Kundenstamm ist dafür nicht nötig: Zahlungsstatus und Kontaktdaten hängen an der einzelnen Anfrage, nicht an einem Kundenkonto.

### 11.1 Zahlungsweg pro Studio

Jedes Studio erhält das Attribut *Zahlungsweg* (Standard: direkt an mich):

- **Über Studio:** Das Studio stellt dem Kunden in Rechnung bzw. bucht ab. Mein System zeigt nur einen Hinweis in der Zusage und führt keinen Zahlungsstatus. Offen: Muss der Kunde dafür ein Konto im Studio-System haben (Abschnitt 15)?
- **Direkt an mich:** Die Zusage enthält die Zahlungsinformationen (11.2); die Anfrage erhält einen Zahlungsstatus *offen / bezahlt*.

### 11.2 Zahlungsmittel bei Direktzahlung

| Option | Wie es funktioniert | Kosten | Aufwand Abgleich | Kundendaten nötig |
| --- | --- | --- | --- | --- |
| QR-Rechnung, selbst erzeugt | System erzeugt pro Anfrage eine QR-Rechnung mit meiner IBAN, Betrag und Referenz = Anfragenummer; Kunde scannt mit E-Banking-App. Freie Bibliotheken z. B. [swissqrbill](https://github.com/schoero/swissqrbill) (JS) oder [qrbill](https://github.com/claudep/swiss-qr-bill) (Python) | keine Gebühren | Manuell im E-Banking anhand Referenz, später automatisierbar | Keine; Angaben zum Zahlungspflichtigen sind optional |
| TWINT via Zahlungslink ([Payrexx](https://www.startupschwiiz.ch/bewertungen/payrexx)) | Zahlungslink pro Anfrage mit TWINT, Karte, PostFinance; Payrexx richtet den TWINT-Händlerzugang ein | Transaktionsgebühr, TWINT ca. [1.3 %](https://www.startupschwiiz.ch/vergleich/worldline-vs-sumup-vs-payrexx) je nach Tarif | Status beim Anbieter sichtbar; automatisch per API ab Standard-Tarif | Beim Zahlungsanbieter, nicht bei mir |

**Empfehlung Lean Start:** Selbst erzeugte QR-Rechnung in der Zusage-Mail (kostenlos, keine Kundenstammdaten) plus optional ein Payrexx-Zahlungslink für TWINT, im Lean Start manuell im Dashboard erstellt und in die Zusage kopiert. Den Status *bezahlt* setze ich per Klick, sobald die Zahlung im E-Banking bzw. bei Payrexx sichtbar ist. Konditionen und Tarife der Anbieter sind vor dem Entscheid direkt zu prüfen.

**Umgesetzt:** Die Zusage enthält eine QR-Rechnung als PDF. Sie ist sofort fällig, weist die MWST aus (ich bin MWST-pflichtig, die Preise verstehen sich inklusive) und trägt die Anfragenummer als Referenz. Den Status *bezahlt* setze ich per Klick. Braucht ein Kunde eine Rechnung mit seiner Adresse, trägt er sie nach der Zusage über seinen Link ein; das Formular fragt keine Adresse ab. Der TWINT-Zahlungslink ist nicht umgesetzt.

**Trennung von der Buchung:** Die Bezahlung ist ein eigener Teil mit eigener Schnittstelle und eigenen Daten (offen/bezahlt, Rechnungsadresse, Konto, MWST, welches Studio selbst kassiert). Eine andere Bezahllösung lässt sich einsetzen, ohne den Buchungsteil umzubauen. Eine Buchhaltung ersetzt das System nicht: keine fortlaufenden Rechnungsnummern, keine Gutschriften, kein Archiv.

### 11.3 Stornierung

- **Storno durch Kunden:** kostenlos bis 24 h vor Termin für die erste Stunde (Assessment) und Einzelstunden, danach wird der volle Betrag fällig. Geplante Stunden (Serie ab 6 vorausgeplanten Stunden à 60 Min., ab Beginn angeboten) sind beidseitig verbindlich: Die Serie wird als Ganzes verrechnet und nicht zurückerstattet. Ein Termin, der mindestens 7 Tage vorher abgesagt wird (etwa wegen Ferien oder eines Wettkampfs), wird zu einer anderen Zeit nachgeholt; bei späterer Absage verfällt er.
- **Storno durch mich:** jederzeit möglich, mit Angebot eines Ersatztermins; bereits bezahlte Beträge werden zurückerstattet (Banküberweisung bzw. über den Zahlungsanbieter).
- **Studiokosten:** Meine Stornofrist beim Kunden muss mindestens so lang sein wie die Stornofrist des Studios mir gegenüber; für Einzelstunden also höchstens 24 h.

Im System gilt für einzelne Termine die Frist von 24 h und für Termine einer Serie die Frist von 7 Tagen (beides einstellbar). Sage ich selbst einen Termin einer Serie ab, wird er immer nachgeholt. Geld fliesst nie automatisch: Geschuldete Beträge und fällige Rückerstattungen zeigt das System nur an.

Die genauen Fristen je Studio sind noch offen (Abschnitt 15).

## 12. Nicht-funktionale Anforderungen

| Bereich | Anforderung |
| --- | --- |
| Datenschutz | Konform mit revDSG (und DSGVO bei Kunden aus der EU); Datenschutzerklärung nennt Google als Auftragsbearbeiter; nur nötige Daten erheben; Löschung von Kundendaten 60 Tage nach dem Termin (von vergangenen Terminen bleibt nur der Name; bei offener Zahlung erst nach dem Bezahlen) |
| Zuverlässigkeit | Nie einen Slot anbieten, der laut aktuellen Daten belegt ist; bei Datenlücken Slots ausblenden statt anzeigen |
| Parallelität | Zwei gleichzeitige Bestätigungen für dieselbe Zeit: nur die erste gilt. Mehrere offene Anfragen für dieselbe Zeit sind erlaubt |
| Zeitzonen | Alle Zeiten in Europe/Zurich, Sommer-/Winterzeit korrekt |
| Bedienbarkeit | Mobile first; Anfrage in unter 1 Minute; barrierearm (Tastatur, Kontraste) |
| Performance | Verfügbarkeiten laden in unter 2 s |
| Betrieb | Geringe laufende Kosten; Protokoll aller Statuswechsel; Benachrichtigung an mich bei Sync-Fehlern |

## 13. Umsetzung

Umgesetzt wird eine Eigenentwicklung als eigenständiger Dienst in TypeScript, vorerst nur für mich, aber so gebaut, dass er später zu einem SaaS ausgebaut werden kann; Vergleich und Begründung stehen im Anhang A.2.

| Teil | Umsetzung |
| --- | --- |
| Repository | `dsdsdsdsdsds/studio-booking-system`, getrennt von der Webseite |
| Anwendung | pnpm-Monorepo: \`apps/api\` (Hono-Server mit API, Cron, E-Mails), \`packages/core\` (Verfügbarkeitslogik ohne Framework), \`packages/widget\` (Formular), später \`apps/admin\` |
| Datenbank | Postgres mit Drizzle ORM; jede Tabelle hat eine Mandanten-ID (vorerst ein Mandant) |
| Schnittstelle zur Webseite | Eigene JSON-API (freie Slots, Anfrage senden); die Webseite (pw-nuxt-kickstart, statisch generiert) ruft sie im Browser auf |
| Formular | Vue-Komponente, zusätzlich als Web Component für fremde Seiten baubar |
| Kalender | Google Calendar API und iCal-Feeds; Verfügbarkeitslogik als reine, getestete Funktionen |
| Admin im Lean Start | Signierte Links in E-Mails; Einstellungen, Kalender, Studios, Räume, Angebote und die Übersicht der Anfragen auf eigenen Seiten mit Anmeldung per Link |
| Zahlung | QR-Rechnung mit `swissqrbill`, TWINT-Link später |
| Tests | Vitest, Schwerpunkt Verfügbarkeitslogik |
| Betrieb | Container auf Schweizer Hosting, getrennt vom PHP-Hosting der Webseite |

## 14. Ausbaustufen

Jede Stufe baut auf der vorherigen auf, ohne die Architektur zu ändern; die nächste Stufe lohnt sich erst, wenn der manuelle Aufwand spürbar wird.

| Stufe | Inhalt | Auslöser für die nächste Stufe |
| --- | --- | --- |
| 1 – Lean Start | Anfrage, manuelle Bestätigung, manuelle Studiobuchung, Zahlung vor Ort oder per Link | Viele Anfragen pro Woche, Wartezeit kostet Kunden |
| 2 – Komfort | Online-Zahlung, Kunden-Umbuchung per Link, Admin-Übersicht, Serienanfrage für geplante Stunden | Wiederkehrende Kunden, häufige Umbuchungen |
| 3 – Teilautomatik | Automatische Zusage für Slots in fest zugesagten Freigabefenstern eines Studios | Ein Studio bietet eine API oder Kontingente |
| 4 – Vollautomatik | Direkte Buchung im Studio-System per API, Sofortbuchung für Kunden | – |

## 15. Offene Punkte

- [x] Wie läuft die Studiomiete heute ab: selbst buchen im Portal oder Absprache mit dem Betreiber?

  Entschieden: Ich buche die Studios selbst im jeweiligen Buchungsportal (PTminder bzw. Kenko).
- [x] Welche Studios pro Standort, mit welchem System (PTminder / Kenko)?

  Entschieden: Zug = Studio Mojo (PTminder, mehrere Räume), Zürich = Studio xoxo (Kenko). Raumnamen und Öffnungszeiten werden beim Einrichten erfasst.
- [x] Die Studios geben einen Raum- oder Staff-Kalender per Google-Sync für mich frei (bestätigt). Noch offen pro Studio: Belegung oder Freigabefenster?

  Entschieden: Feed-Art Belegung (beim Einrichten je Studio bestätigen). Freie Zeit = Öffnungszeiten minus Belegungen, daher werden die Öffnungszeiten jedes Studios benötigt.
- [x] Standort-Exklusivität: ganzer Tag pro Stadt oder nur Reisezeit-Puffer?

  Entschieden: einstellbarer Reisezeit-Puffer zwischen Standorten, Standard 2 h (Abschnitt 5, Regel 3).
- [x] Angebotene Termindauern und Slot-Raster

  Entschieden: Dauer je Angebot, Startzeiten zur vollen oder halben Stunde (Abschnitt 5, Regel 7). Das Assessment mit 90 Min. ist ebenfalls buchbar (Angebot im Datenmodell).
- [x] Puffer, Mindestvorlauf und Buchungshorizont bestätigen (Vorschläge in Abschnitt 5)

  Entschieden: kein Auf-/Abbau-Puffer, Mindestvorlauf 24 h (gleich lang wie die Ablauffrist für Anfragen), Buchungshorizont 6 Wochen (Abschnitt 5).
- [x] Zahlungsart im Lean Start

  Entschieden: Direktzahlung per QR-Rechnung oder TWINT (Abschnitt 11).
- [x] Wird die Studio-Adresse vor der Zusage angezeigt?

  Entschieden: Vorher nur ungefähre Lage mit Distanz zum Bahnhof, genaue Adresse in der Zusage (K8).

* [ ] Bietet Kenko (oder das jeweilige Studio) zusätzlich einen iCal-Link an, damit Google nicht zwingend ist?
* [x] Wie wichtig ist Ende-zu-Ende-Verschlüsselung bzw. Datenhaltung ausserhalb von Google? Entscheidet zwischen Google-only und Hybridvariante (Anhang A.1)

  Entschieden: Im Lean Start nur Google. Datenhaltung ausserhalb von Google (Hybridvariante) bleibt ein Ziel für eine spätere Stufe.

- [ ] Zahlungsweg «Über Studio»: Wie rechnet das Studio mit dem Kunden ab, und muss der Kunde dazu im Studio-System registriert sein?
- [ ] Zahlungsanbieter für TWINT wählen (Payrexx oder Alternative) und aktuelle Tarife einholen
- [x] Preise pro Standort bzw. Studio und Dauer festlegen

  Entschieden: Assessment CHF 180, Einzelstunde CHF 140 Startpreis bis März 2027 (Angebot im Datenmodell).

## 16. Entscheide während der Umsetzung

Diese Entscheide vom 7. Dezember 2026 weichen vom ursprünglichen Pflichtenheft ab oder ergänzen es; die betroffenen Abschnitte sind nachgeführt.

| Thema | Entscheid | Abschnitt |
| --- | --- | --- |
| Offene Anfragen | Blockieren die Zeit nicht; erst die Bestätigung sperrt. Umschaltbar als Einstellung | 5, 6 |
| Eigener Kalender | Das System schreibt in keinen Kalender, auch nicht in meinen; bestätigte Termine führt es selbst und bietet sie als Kalender an, den ich in meiner Kalender-App abonniere | 6 |
| Eigene Verfügbarkeit | Wählbar: nur in «Verfügbar»-Fenstern oder immer ausser wenn blockiert | 5 |
| Mehrsprachigkeit | Pflicht: Englisch als Standard, Deutsch als erste Erweiterung, Du-Form | 7 |
| KI-Assistenten | Dürfen im Auftrag eines Kunden anfragen; die Anfrage ist als solche gekennzeichnet. Der Spamschutz wird nirgends öffentlich beschrieben | 7, 9 |
| Rückzug | Der Kunde kann eine offene Anfrage selbst zurückziehen | 6 |
| Alternative | Die Annahme bestätigt nicht automatisch; ich kann Vorschläge ersetzen oder zurückziehen | 6 |
| Geplante Stunden | Eine Rechnung über die ganze Serie, keine Rückerstattung. Absage bis 7 Tage vorher: Der Termin wird nachgeholt, danach verfällt er. Muss in den AGB und auf der Webseite gleich stehen. Serientermine erfasse ich gemeinsam als Serie im Namen des Kunden (eine Zusage mit allen Terminen) | 11.3 |
| Aufbewahrung | 60 Tage nach dem Termin; von vergangenen Terminen bleibt nur der Name, bei offener Zahlung erst nach dem Bezahlen; abgelehnte, verfallene und stornierte Anfragen werden anonymisiert | 12 |
| Rechnung | QR-Rechnung mit MWST, Preise inklusive, sofort fällig (steht in den AGB); Rechnung mit Adresse nur auf Wunsch des Kunden nach der Zusage | 11.2 |
| Bezahlung und Buchung | Getrennte Teile mit eigener Schnittstelle und eigenen Daten | 11 |
| Preise | Stehen auch auf der Webseite und werden dort von Hand gepflegt; massgeblich für Anfrage und Rechnung ist das Buchungssystem | 7 |
| Einstellungen | Eigene Seiten mit Anmeldung per Link an meine E-Mail-Adresse, ohne Passwort; ein zusätzliches Passwort ist vorgemerkt | 8 |
| Entfernen von Studios und Räumen | Warnung bei bevorstehenden bestätigten Terminen, keine Sperre | 8 |
| Meldungen | E-Mail an mich, wenn ein Kalender nicht lesbar ist, eine E-Mail endgültig scheitert oder Zahlungsinformationen nicht erzeugt werden konnten | 12 |
| E-Mail-Texte | Stehen je Sprache fest im System, nicht als pflegbare Vorlagen | 10 |

## Anhang: Entscheidungsgrundlagen

Die folgenden Vergleiche begründen Entscheide im Pflichtenheft; sie sind selbst keine Anforderungen.

### A.1 Alternativen zu Google Calendar: Proton Calendar und EteSync

Proton Calendar eignet sich nicht als zentrale Datenquelle; EteSync ist technisch machbar, aber aufwändig. Google bleibt für den Lean Start die pragmatische Wahl, weil PTminder und Kenko nur dorthin synchronisieren.

| Kriterium | Google Calendar | Proton Calendar | EteSync |
| --- | --- | --- | --- |
| Programmatischer Zugriff | Offizielle API | Keine API, kein [CalDAV](https://proton.me/support/subscribe-to-external-calendar); nur inoffizielle, reverse-engineerte Bridges wie [protoxide](https://github.com/mathewcsims/protoxide), die jederzeit brechen können | SDK ([Etebase](https://www.github.com/etesync/etebase-js)) und lokale CalDAV-Bridge [etesync-dav](https://github.com/etesync/etesync-dav) (Beta) |
| Studio-Feeds (PTminder, Kenko) | Direkter Sync, PTminder alle 5 Min. | Nur iCal-Abo, schreibgeschützt, Aktualisierung alle [8–16 h](https://blog.mailfence.com/proton-calendar-support-caldav/) | Keine direkte Anbindung; Backend müsste Feeds selbst lesen |
| Provisorische Termine schreiben | Ja | Nur über inoffizielle Bridge | Ja, über SDK oder Bridge |
| Ende-zu-Ende-Verschlüsselung | Nein | Ja | Ja, zusätzlich selbst hostbar |
| Eigene Verfügbarkeit mobil pflegen | App | App | App bzw. Web |
| Aufwand Integration | Gering | Hoch, instabil | Mittel bis hoch |

**Wichtige Einschränkungen:**

- **Kenko bindet Google voraus:** Kenko synchronisiert nur in einen Google-Kalender. Ohne Google-Konto braucht es einen iCal-Link von Kenko (offen, Abschnitt 15).
- **E2EE hilft hier wenig:** Damit das Backend Verfügbarkeiten berechnen kann, braucht es die Zugangsdaten bzw. Schlüssel. Das Backend wird damit ohnehin zum Punkt, an dem die Daten lesbar sind.
- **Proton-Aktualität:** 8–16 h Verzögerung bei Studio-Feeds ist für Verfügbarkeiten unbrauchbar.

**Denkbare Hybridvariante:** Google dient nur als Relais für die Studio-Feeds (keine Kundendaten). Meine Verfügbarkeit und die Anfragen liegen in einem CalDAV-Kalender (EteSync via Bridge oder ein Standard-CalDAV-Server). Kundendaten bleiben so ausserhalb von Google.

**Fundstück:** [Zeitfenster](https://github.com/Embedded-Focus/zeitfenster) ist ein kleines Open-Source-Projekt (MIT), das CalDAV- und iCal-Kalender nur liest, freie Slots anzeigt und Anfragen als .ics-Entwurf per E-Mail schickt. Das entspricht weitgehend dem Lean Start und passt zur Hybridvariante. Es verknüpft Kalender jedoch nur als Schnittmenge (alle müssen frei sein), die Oder-Logik über Studios fehlt; zudem sehr junges Projekt mit wenig Verbreitung.

### A.2 Umsetzung: Eigenentwicklung oder Cal.com

| Kriterium | Cal.com (gehostet oder selbst betrieben) | Eigenentwicklung |
| --- | --- | --- |
| Anfrage mit Bestätigung | Vorhanden: Einstellung [Requires Confirmation](https://cal.com/help/event-types/how-to-requires) pro Event-Typ | Selbst zu bauen |
| Google-Calendar-Anbindung, E-Mails, Erinnerungen | Vorhanden | Selbst zu bauen |
| Standorte | Ein Event-Typ pro Standort | Frei modellierbar |
| «Mindestens ein Studio frei» (Oder-Logik) | Zu prüfen: Kalender werden als Konflikte geprüft, also Und-Logik; bei 1 Studio pro Standort unproblematisch | Frei modellierbar |
| Freigabefenster-Feeds | Zu prüfen | Frei modellierbar |
| Aufwand bis zum Start | Tage | Wochen |
| Laufende Kosten | Abo oder Hosting | Hosting + eigene Wartung |

**Entscheid:** Eigenentwicklung. Die Verfügbarkeitslogik (mindestens ein Studio frei, Reisezeit zwischen Standorten), der Anfrage-Workflow und die Direktzahlung lassen sich so ohne Umwege abbilden. Cal.com und Zeitfenster dienen nur als Referenz für Funktionen.
