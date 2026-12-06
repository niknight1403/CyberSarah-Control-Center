# Geschützte Revenue-Bridge: lesender Standby

Vorbereiteter Ersatz für die lesenden Zugriffe auf HARA und Expansion. Diese
Variante startet weder das große Revenue OS noch Agenten, Jobs, Publishing,
Stripe oder Migrationen. Der Dienst erstellt keine Datenbank und ändert kein
Schema. **Nicht als vollständigen Ersatz in den Release-Workflow eintragen.**
Der Startstatus lautet bei geprüfter Verbindung und acht lesbaren Tabellen
`read_only`, nicht `ready`. Die vorhandene Release-Abnahme muss daher weiterhin
fehlschlagen, solange die vollständige Engine und ihr Datenbankzugang nicht
wieder funktionsfähig sind.

| Aufruf | Verhalten |
|---|---|
| `GET /api/healthz` | `200 read_only` nach echten, feldgenauen Leseproben; sonst `503`. Nur Status, keine Daten. |
| `GET /api/hara/overview` | Nur mit Bridge-Key, begrenzte Vorschlags- und Ergebnisfelder. |
| `GET /api/expansion/chancen`, `GET /api/expansion/status` | Nur mit Bridge-Key, begrenzte Chancen bzw. Statuszählung. |
| Scan- und andere Schreibaufrufe | Keine Ausführung. Bekannte Scanpfade ohne gültigen Key: `403`; mit Key: `405`. |

## Isoliert prüfen

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
```

Der bereitgelegte Blueprint `render.standby.yaml` ist **nicht** der
Root-Blueprint und wird nicht automatisch ausgerollt. Er beschreibt einen
einzelnen optionalen Webdienst im Free-Tarif mit manuellen Deploys.
Kein zweiter Datenbankdienst ist vorgesehen. Vor einer Aktivierung im
bestehenden Workspace freie Kapazität und Kosten ausdrücklich überprüfen.

Nur zwei separate Geheimnisse im Secret Store des Standby-Diensts setzen:
`BRIDGE_KEY` (eigenes zufälliges Geheimnis, z. B. 32 Byte in Hex) und
`BRIDGE_DATABASE_URL` (freigegebener Lesezugang zur **bestehenden** Datenbank
mit Zertifikatsprüfung, exakt `sslmode=verify-full`). Keine Werte in
Repository, Chat oder Logs. Die Datenbankrolle erhält ausschließlich die
benötigten SELECT-Rechte auf den acht Revenue-Tabellen; keine Eigentümerschaft,
kein INSERT/UPDATE/DELETE/DDL und keine Mitgliedschaft in Schreibrollen.
Zusätzlich läuft jede Abfrage in einer Postgres-Read-only-Transaktion.
Keinen Postgres-Port für das Internet öffnen und keine ungeprüften Zertifikate
akzeptieren. Wenn kein TLS-geprüfter Lesezugang vorliegt, nicht ausrollen.

Vor einer Produktionsumschaltung müssen die getrennte, geschützte Zieladresse
und der zulässige Datenumfang freigegeben sein. Die Anwendung liest HARA,
SaaS und Cross-Sell derzeit auch direkt aus Postgres; diese Pfade werden hier
weder umgestellt noch als wiederhergestellt gemeldet. Die Live-Scans bleiben
auf dem Standby bewusst aus.
