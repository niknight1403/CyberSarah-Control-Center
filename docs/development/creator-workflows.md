# Creator Studio: Entwürfe, Packs und belegtes Feedback

Die drei Karten stehen im administrativen Bereich von **KI-Influenza-Team**. Es werden keine neuen Hosting-Dienste oder Zugangsdaten benötigt. Der Entwurfsdienst verwendet die vorhandenen, serverseitig konfigurierten LLM-Routen; ein erfolgreicher Test der Software sagt nichts über die aktuelle Verfügbarkeit eines externen Modells aus.

## Registry und Synchronisierung

- `creatorCapabilities.list` liefert aktive Packs, Kataloge, Werkzeuge, Plugins und die Generationsnummer. Der Editor lädt das echte aktuelle Manifest und setzt die nächste Revision vor. Es gilt ein striktes, versioniertes Schema; unbekannte oder nicht referenzierte ausführbare Module werden nicht geladen.
- `creatorCapabilities.activate` validiert Referenzen und führt die lokal eingebauten Werkzeuge und Plugins mit Prüfeingaben aus. Ein Konflikt, fehlerhafter Test oder Timeout lässt den bisherigen Stand unverändert. `rollback` stellt die zuvor aktive Fassung wieder her. Generationsvergleich verhindert das Überschreiben einer parallel veröffentlichten Fassung. Der Zustand liegt im bestehenden Postgres-JSONB-Speicher.
- `creatorCapabilities.execute` prüft die aktive Generation, Pack-Freigabe und Werkzeugparameter. Ergebnisse bleiben Vorschauen: bis zu 30 plattformspezifische Text-/Schnittentwürfe, Kooperationsentwurf, UTM-Link ohne Tracking-Versprechen oder bewertetes Signal mit Herkunft. Der Editor akzeptiert keine externen Programme, Router-URLs oder Provider-Schlüssel.

## Redaktion und Datenherkunft

- `creatorCommercialDrafts.list/generate/transition` verwalten private Entwürfe für die angemeldete Redaktion. Migration `0041_creator_commercial_drafts.sql` muss vor Nutzung wie die bestehenden Drizzle-Migrationen eingespielt werden. Ein Antragsschlüssel schützt gegen eine doppelte Anfrage. Nach Strukturprüfung bleibt der Entwurf bis zur menschlichen Freigabe gesperrt. Freigabe, Ablehnung und Export sind keine Veröffentlichung, kein Versand und keine Zahlungsaktion.
- `growthNetwork.creatorFeedback` verwendet belegte, bereits gespeicherte Publishing-Insights. Login, alter Datensatz und fehlende Messung sind keine positive LIVE-Bestätigung. Nicht belegbare Umsätze, Retention oder Conversion bleiben unbekannt statt Null oder Schätzwert.
- `growthNetwork.paperFunnelPreview` ist eine nebenwirkungsfreie Simulation. Ergebnisse sind als PAPER markiert und fließen niemals in LIVE-Reports ein. Automatisches Live-Posting, Live-Outreach, Checkout und Änderung von Angeboten sind nicht Teil dieses Workflows.

## Prüfung vor Merge

```sh
npm ci --no-audit --no-fund
npm run check
npm run lint
npm test
npm run build
npm run audit:growth
git diff --check
```

Die Secret-Hygiene prüft Dateinamen im Index und meldet potenzielle Credential-Treffer ohne deren Inhalt. Alte Git-Commits werden von einer Entfernung aus dem aktuellen Index nicht verändert. Aktive Zugangsdaten müssen bei einem bestätigten historischen Fund rotiert werden.
