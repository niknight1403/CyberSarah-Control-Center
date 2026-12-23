# CyberSarah · Sprint vom 23.12.2026 bis 05.01.2027

Die Tagesgrenze liegt in Europe/Berlin. Kalender und Inhalte stehen in
`lib/cs-sprint.json`. Die Drizzle-Migration 0045 läuft vor dem Serverstart im Docker-Image.
Der Server legt fehlende Einträge beim Start an. Ein erneuter Seed erhält die
Freigaben und bearbeiteten Skripte. Bei einem fehlgeschlagenen Seed im Quellprojekt mit
konfigurierter DATABASE_URL nach erfolgreicher Migration erneut ausführen.

```sh
node --import tsx scripts/seed-sprint-cs2026.ts
```

## Prüfung nach dem Merge

1. Im Adminbereich AI Influenza Team unter Revenue den Tagesplan öffnen. An Tag 3
   erscheinen drei Karten zu BROT1. Eine Freigabe erfasst nur den internen Plan.
   Keine Klicks zur Probe im Live-System. Vor dem Freigeben alle drei Skripte prüfen.
2. In einer isolierten Vorschau den Link der IG-Karte öffnen und neu laden. Ein Besuch
   bleibt ein Besuch. Dann TT öffnen. Der neue Link gewinnt. Keine Testkäufe auslösen.
   Der Browser speichert nur Besuchs-ID und Ablauf. Der Server prüft die sieben Tage
   bei jedem Checkout erneut. Ein weitergeleiteter Link belegt die Linkquelle, keine
   individuelle Videowiedergabe.
3. Bei der nächsten echten Starter-Buchung Session und Abo vergleichen. Auf beiden
   müssen campaign, source, creator, post_id, variant, industry, offer und visit_id
   übereinstimmen. Ohne echte Buchung bleibt diese Live-Prüfung offen. Erst eine
   bezahlte Rechnung mit verifizierter Live-Belastung zählt. Für asynchrone Erstattungen
   zusätzlich refund.updated am bestehenden signaturgeprüften Stripe-Endpoint prüfen.

## Auswertung

Nach externer Veröffentlichung die Plattform-ID hinterlegen. Der Zeitstempel
dokumentiert die manuelle Bestätigung. Kumulative Originalwerte je Plattform
und Beitrag übernehmen, Retention in Prozent von 0 bis 100. Fehlende Retention
leer lassen. Es gibt keinen automatischen Metricool-Import oder Export.
Die Auswertung läuft beim Laden, bei Aktualisierung und bei geöffneter Ansicht
jede Minute. Wenige Kommentare entsprechen unter 0,5 % der Aufrufe bei guter
Retention. Der DM-Übergang wird bei mindestens zehn Kommentaren und weniger
als einem Besuch pro zehn Kommentare markiert. Links und Antworten nur nach
menschlicher Prüfung und auf Wunsch weitergeben.

## Lokale Prüfung

```sh
npm ci
npm ci --prefix workspace-service
npm run check
npm run lint
npx vitest run tests/sprint.test.ts
# Ausschließlich mit frischer, isolierter PostgreSQL-Instanz auf localhost:54837
VC_TEST_PORT=54837 node --import tsx --test tests/sprint.integration.ts
```

Die Integration legt Tabellen in der leeren Testdatenbank postgres an und ändert
Testdaten. Der Android-Workflow stellt dafür einen separaten PostgreSQL-Dienst bereit.
