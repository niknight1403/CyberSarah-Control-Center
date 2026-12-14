# Changelog

Alle nennenswerten Aenderungen am CyberSarah Control Center werden hier
dokumentiert. Releases folgen der Versionierung MAJOR.MINOR.PATCH;
Sprint-Abschnitte darunter liefern die Detailtiefe je Iteration.

## 06.12.2026 — Release v4.3.1: Verständlicher Systemwechsel

- Die Hauptnavigation heißt Start, Umsatz, Studio, Agenten und Konto. Die Systemwahl sitzt getrennt davon oben im Umsatzbereich.
- Systemkarten umbrechen anhand der verfügbaren Breite, unterstützen große Schrift und markieren den aktiven Bereich zusätzlich zum Farbakzent.
- Das Agentenstudio auf dem Dashboard zeigt eine skalierbare Orbitalgrafik mit echtem Status; bestehende Ziele und Berechtigungen bleiben unverändert.

## 11.11.2026 — Sprint 11.4: "unklar" trennt Entscheidung von kaputtem Zugang

- **Problem in der Oberflaeche:** die Betriebsuebersicht zeigte `Unklar 19`. Der Zaehler vermischte zwei Dinge mit verschiedenen naechsten Schritten — Vorgaenge, die eine menschliche Entscheidung brauchen, und Vorgaenge, deren Plattformzugang unbrauchbar ist.
- **Neu:** `summarizeUncertainBlockers` wertet die gespeicherten Fehlertexte der unklaren Vorgaenge aus und trennt Zugangsblocker (HTTP 401, `invalid_grant`, `invalid_request`) von echter Unklarheit. Ergebnis: `credentialsBlocked` je Plattform, ein Satz Handlungsanweisung je Plattform und eine Note wie "19 von 19 unklaren Vorgaengen sind durch einen unbrauchbaren Zugang blockiert, nicht durch fehlende Informationen".
- **UI:** die Karte "Publishing – Betriebsübersicht" zeigt bei Bedarf den Block "Unklare Vorgänge: Zugang prüfen" mit Handlungsanweisung und dem maskierten letzten Grund. Kein erfundener Zustand: Grundlage sind ausschliesslich gespeicherte Fehlertexte des eigenen Kontos.
- **Ehrlich zur Datenlage:** neue Laeufe schreiben fuer blockierte Vorgaenge keinen weiteren Fehlertext, deshalb erklaert die Karte den Unterschied zwischen altem Befund und neuem Verhalten.
- 3 neue Tests, 4.204 Tests gruen.

## 11.11.2026 — Sprint 11.3: toter X-Zugang wird zum Handlungsbedarf, nicht zu 19 Meldungen

- **Befund (bewiesen):** `Grund: ... X lehnt den Token ab (HTTP 401): env: X-Refresh fehlgeschlagen (400): invalid_request Value passed for the token was invalid.` Der gespeicherte X-Refresh-Token ist tot; jede Leseabfrage scheitert, unabhaengig vom Code.
- **Verhalten neu:** der Aufloesungslauf erkennt den abgelehnten Token an der ersten Pruefung (`HTTP 401` / `invalid_grant`), ueberspringt danach alle weiteren Vorgaenge dieser Plattform und meldet `Zugang blockiert: x=<n>` plus `Blocker: <grund>`. Ein Vorflug ueber den Token-Service half nicht, weil `resolveXToken` den abgelaufenen Env-Bootstrap weiterhin als Token zurueckgibt.
- **Wichtig:** das ist keine stille Ausnahme. Die Vorgaenge bleiben offen und erscheinen weiter in der Warteschlange — nur ohne 19-fache Wiederholung derselben Ursache.
- `isPermanentCredentialFailure` trennt Zugangsfehler (401/`invalid_grant`/`invalid_request`) von Netz- und Providerstoerungen (503 usw.). 2 neue Tests, 4.201 Tests gruen.

## 11.11.2026 — Sprint 11.2: X-Pruefung nutzt den Token-Service

- **Befund aus dem Messlauf:** 19 von 19 Vorgaengen beim Menschen, alle auf X, Klartext `Plattformabfrage fehlgeschlagen: HTTP 401`.
- **Ursache:** die Verifikation las den statischen Env-Token (`X_PUBLISH_TOKEN`), waehrend der Autopilot den rotierenden DB-Token ueber `resolveXToken` nutzt. Nach der ersten Rotation war der Env-Wert abgelaufen — jede Pruefung musste scheitern.
- **Fix:** `verifyPublishingOnPlatform` loest den X-Token ueber `resolveXToken` auf (DB bevorzugt) und frischt bei HTTP 401 genau einmal zwangsweise auf, dann ehrlich `unverifiable` mit Grund.
- **Nachweise:** 3 neue Tests, 4.199 Tests gruen, `tsc` und ESLint sauber.

## 11.11.2026 — Sprint 11.1: Aufloesung greift auch bei Altjobs

- **Befund aus dem Produktionslauf:** 19 Vorgaenge geprueft, 19 beim Menschen. Ursache: Jobs vor Sprint 11 haben keinen gespeicherten Sendetext, die Pruefung verweigerte deshalb den Abgleich — ehrlich, aber nutzlos.
- **Quell-Entwurf als Textgrundlage:** `resolveVerificationText` nimmt den gespeicherten Sendetext, sonst den freigegebenen Quell-Entwurf (`source_draft_id`). Fehlt beides, bleibt es beim Menschen. Der gefundene Text wird einmalig am Job nachgetragen.
- **Zweiter Befund, behoben:** die Mindestwartezeit verglich das Alter der Pruefung statt des Versands und hielt damit jeden Vorgang ewig in `wait` (PR #300).
- **Nachweise:** 4 neue Tests, 4.195 Tests gruen, `tsc` und ESLint sauber.

## 11.11.2026 — Sprint 11: Autonome Abschluesse statt Endlos-Wartezustaende

- **Ungeklaerte Veroeffentlichungen loesen sich selbst auf:** `lib/publishing-auto-resolution-logic.ts` entscheidet aus einer echten, rein lesenden Plattformpruefung — gefunden wird bestaetigt, nicht gefunden wird nach 72 Stunden ohne Neuversand geschlossen, nicht pruefbar bleibt beim Menschen. Ohne Nachweis wird nie geschlossen.
- **Schreibgeschuetzte Pruefung:** `server/publishing-auto-resolution.ts` liest Bluesky (oeffentlich), X, Threads, Instagram und LinkedIn; TikTok hat keinen Lesepfad und wird ehrlich als solcher gemeldet. Jeder HTTP-Fehler ergibt `unverifiable`, nie `not_found`.
- **Sendetext wird festgehalten:** der Publishing-Service speichert den tatsaechlich gesendeten Text vor dem Versand, damit ein Abgleich eindeutig statt Raetselraten ist.
- **Draft-Engine mit Zeitbudget:** 90 s im Cron, 25 s interaktiv; der Lauf liefert `truncated` und `elapsedMs` und benennt offene Arbeit im Bericht statt minutenlang zu laden.
- **Betrieb:** neuer Cron-Endpunkt `/api/cron/publishing-resolution` und stuendlicher Workflow `publishing-resolution.yml`; Admin-Karte nennt jetzt die fehlenden Bedingungen am grauen Bestaetigungsknopf, die Entwurfskarte zeigt einen ehrlichen Laufbericht.
- **Nachweise:** 23 neue Tests (`publishing-auto-resolution`, `draft-engine-budget`), `tsc` sauber. Doku: `docs/2026-11-11_SPRINT_11_AUTONOME_AUFLOESUNG.md`.

## 11.11.2026 — Release v4.3.0: Autonomes MCP-Governance-System (Sprints 1-10)

- **Version 4.3.0** (`package.json`, `package-lock.json`, `app.config.ts`) — naechste Minor nach dem letzten Release v4.2.1; buendelt zehn Sprints zur MCP-Governance. Die `package.json` stand seit v4.2.1 faelschlich auf 3.1.1, das ist damit korrigiert.
- **Registry, Vault, Supervisor:** Multi-Server-Verwaltung mit Health-Score, AES-256-GCM-Zugangsdaten und Circuit Breaker.
- **Governance und Agenten:** semantische Tool-Suche, Risikoklassen, Policy-Gate, Argument-Sanitizing, Agenten als pruefbare Spezifikation.
- **Ausfuehrung:** Team-Orchestrierung, Run-Engine mit harten Limits, Execution Bridge mit Audit ohne Argumentwerte, Freigabe-Workflow mit Vier-Augen-Prinzip und Ablauf.
- **Sicherheit im Standard:** Live-Aufrufe nur mit `MCP_LIVE_EXECUTION=1`; ohne Executor bleibt `refusingExecutor` aktiv, es wird kein Erfolg vorgetaeuscht.
- **Nachweise:** `tsc` sauber, Build gruen, 493 Dateien / 4.168 Tests gruen, ESLint 0 Fehler. Release-Notizen: `docs/releases/v4.3.0.md`.
- **Offene Punkte:** kein Ende-zu-Ende-Lauf gegen einen echten Fremd-MCP-Server, kein Cron fuer den Freigabe-Ablauf, keine UI fuer Registry/Laeufe/Freigaben.

## 11.11.2026 — Sprint 1+2: Repository-Audit und Multi-MCP-Server-Registry

- **Audit (Sprint 1):** vollstaendige Capability-Matrix gegen den Code (51 tRPC-Router, 34 Tabellen, 30 Migrationen, 66 Workflows, 476 Testdateien / 3.863 Tests). Ergebnis: fast alle Master-Prompt-Faehigkeiten haben bereits eine Basis; echte Luecken sind Multi-MCP-Verwaltung, zentraler Autopilot-Manager, Agent Factory, Plugin-Manifeste und Discovery-Autopilot. Bericht: `docs/2026-11-11_SPRINT_1_REPOSITORY_AUDIT.md`.
- **Multi-MCP statt einer ENV-Variable:** neue Tabelle `mcp_servers` (Migration `0029`) mit eigenem Berechtigungsprofil, Kostenprofil, Betriebsschalter, Health-Zustand und Discovery-Cache je Server. Zugangsdaten bleiben ENV-Referenzen (`credential_env_var`), nie Werte.
- **Sicherheit zuerst:** neue Server erhalten nur `read` + `network`; `write`/`shell`/`filesystem` ausschliesslich mit `allowSensitivePermissions`. Endpunkte muessen HTTPS sein, ohne Zugangsdaten/Query und ohne private Adressen.
- **Nachweisbarer Health-Zustand:** `mcp.servers.probe` fuehrt `initialize -> tools/list` aus, misst Latenz, speichert Health-Score, Tool-Cache und Fehlergrund (redigiert: Bearer-, `sk-`, `ghp_`-, JWT- und Query-Secrets). Drei Fehlschläge in Folge = nicht erreichbar.
- **Routing und Aufruf:** `mcp.servers.callTool` routet `server::tool`, prueft Server-Rechte vor dem Netzwerk und nutzt den Sitzungs-Cache je Server-Key. Beide Netzwerkpfade laufen durch die bestehende Tool-Proxy-Queue.
- **Ehrliche Grenzen:** SSE-Transport ist registrierbar, aber nicht angebunden (klare Meldung statt Simulation); kein UI in diesem Sprint; kein echter Fremd-Server produktiv geprueft.
- **Belegt durch:** 56 neue Tests (`tests/mcp-server-registry-logic.test.ts`, `tests/mcp-server-service.test.ts`), `tsc --noEmit` sauber, `npm run build` erfolgreich, Gesamtsuite 476 Dateien / 3.863 Tests gruen. Doku: `docs/2026-11-11_SPRINT_2_MCP_MULTI_SERVER.md`.

## 09.11.2026 — Digistore24-IPN: Deploy-Kette repariert, Autopilot gruen

- **Echte Ursache gefunden:** `render-deploy.yml` setzte die Digistore24-Variablen nur im Gate-Schritt, nie im Deploy-Schritt. `buildServiceEnv()` konnte das IPN-Secret deshalb nie an Render geben - der Endpunkt antwortete dauerhaft 503, unabhaengig vom Secret-Store.
- **Behoben:** App- und Domain-Deploy setzen jetzt `DIGISTORE24_API_KEY`, `DIGISTORE24_IPN_SECRET`, `DIGISTORE24_IPN_PASSPHRASE`, `DIGISTORE24_AFFILIATE_ID`. Deploy `42562297072` gruen, Produktion `252ab00`, `/api/health` 200.
- **Digistore24-API-Key produktiv aktiv:** der Autopilot-Lauf 04:40 UTC ist **gruen** (Exit 0, 8 Wartepunkte, keine Blockade) statt rot.
- **Custom Domain registriert:** `api.cybersarah-ki.com` ist in Render angelegt (`unverified`), wartet nur noch auf den DNS-CNAME.
- **Neuer Workflow** `dns-subdomain.yml` legt den CNAME in der Hetzner-Zone an, sobald ein DNS-Token vorliegt (der vorhandene Token ist ein Cloud-Token).
- **Offen, mit Betreiber-Zugang verbunden:** IPN-Passphrase als GitHub-Secret `DIGISTORE24_IPN_SECRET` eintragen und DNS-CNAME `api` setzen. Details: `docs/2026-11-09_DIGISTORE24_IPN_AKTIVIERUNG.md`.

## 09.11.2026 — Autopilot: optionale Kanal-Konfiguration blockiert nicht mehr + Wettbewerbsanalyse

- **Ursache der roten Autopilot-Laeufe gefunden:** der 2h-Lauf meldete ``1 echte Blockade(n)`` — ``Revenue: Digistore24-IPN nicht konfiguriert``. Stripe ist live und fehlerfrei; ein fehlender Schluessel fuer einen *optionalen* zweiten Zahlungskanal ist aber kein Defekt.
- **Neue Trennung:** ``configurationGaps`` (Wartepunkt, Betreiber muss Schluessel setzen) vs. ``blockers`` (echter Defekt). Digistore24-IPN/API-Konfiguration wandert nach ``configurationGaps`` und erscheint im Autopilot als Wartepunkt; echte IPN-Ausfaelle (>=3 Fehler in Folge) bleiben Blockade.
- **Diagnose im Workflow:** Blockade- und Warte-Texte stehen jetzt im Job-Log, damit ein roter Lauf seine Ursache selbst nennt (vorher nur im Server-Log).
- **Wettbewerbsanalyse** als Entscheidungsgrundlage: `docs/2026-11-09_SPRINT_4_WETTBEWERBSANALYSE.md` mit belegten Preisen (Buffer, Metricool, SocialBee, Later, Hootsuite, Sprout Social, HubSpot, GoHighLevel, Klaviyo, Mailchimp, OpusClip, Make, Zapier, Stripe Billing, Canva) und klarer Produktentscheidung (kein Canva-/Mailer-/Hootsuite-Klon).
- **Offene Luecke, ausdruecklich benannt:** fuer deutsche Content-Retainer fehlt eine belegte Preisverteilung; die Paketpreise bleiben Start-Hypothesen, bis 3-5 echte Vergleichsangebote vorliegen.
- **Belegt durch:** 4 Tests in `tests/revenue-throughput-logic.test.ts`, 8 in `tests/control-center-autopilot.test.ts`, `tsc --noEmit` ohne Fehler.

## 09.11.2026 — Belegte Umsatzkennzahlen im Command Dashboard + Fuenf-Bereiche-Navigation

- **Dashboard zeigt Umsatz:** neue Kacheln fuer Umsatz der letzten 30 Tage, MRR, ARR und aktive Abo-Kunden, ausschliesslich fuer Administratoren (`revenue.kpis`, serverseitig rollengeprueft).
- **Keine Schaetzung:** MRR nur aus Abos mit bekanntem Preis; Abos ohne Preis werden gezaehlt und als Luecke benannt, `past_due` wird separat ausgewiesen und nicht in den MRR gerechnet. Ohne Buchungen steht „—" statt 0.
- **Quellen sichtbar:** jede Kennzahl traegt ihre Herkunft (Stripe / eigene Buchungen / keine Quelle) plus Klartext-Grund in der Fusszeile.
- **Navigation vereinheitlicht:** die Desktop-Sidebar fuehrt jetzt dieselben fuenf Bereiche wie die mobile Tab-Bar (Uebersicht · Wachstum & Content · Umsatz & Kunden · KI-Agent · Konto & System). Alte Routen bleiben erreichbar.
- **Autopilot-Diagnose:** der Workflow `control-center-autopilot` schreibt Blockade- und Warte-Texte in die Step-Summary, damit ein roter Lauf seine Ursache selbst nennt.
- **Belegt durch:** 29 neue/erweiterte Tests (`tests/revenue-kpi-logic.test.ts`, `tests/revenue-kpi-service.test.ts`, `tests/dual-sidebar-logic.test.ts`), `tsc --noEmit` ohne Fehler, Server-Build erfolgreich. Audit-Bericht: `docs/2026-11-09_SPRINT_1_REPOSITORY_AUDIT.md`, Sprint-Doku: `docs/2026-11-09_SPRINT_387_COMMAND_DASHBOARD_KENNZAHLEN.md`.
- **Ehrliche Grenze:** es ist weiterhin kein echter Kundenumsatz verbucht; die Kennzahlen bleiben deshalb produktiv leer, bis eine belegte Zahlung existiert.

## 06.11.2026 — Erstgespraech-Anfrage auf der Verkaufsseite (Inbound-Kanal)

- **Neuer Inbound-Kanal:** Auf `/ai-influenza` kann ohne Konto ein Erstgespraech angefragt werden (Name, E-Mail, optional Unternehmen, Paketinteresse, Wunschzeitraum, Anliegen). Pflicht sind Name, gueltige E-Mail und ausdrueckliche Einwilligung.
- **Rechtsgrundlage `customer-requested`:** Die Anfrage ist ein Kontaktwunsch der anfragenden Person. `contactPolicy.maySend` bleibt `false`, `externalSendApproved` bleibt `false`: es geht keine Mail und keine Nachricht automatisch raus.
- **Kein neues Datenmodell:** Die Anfrage landet als Lead in `b2b_network_nodes` (ein Knoten je Unternehmensdomain, Freemail-Adressen je Person) und als Ereignis in `revenue_jobs` (`kind = ai-influenza-intro-request`, Dedupe je Tag ohne Klartext-E-Mail im Schluessel). Keine Migration noetig.
- **Admin-Sicht:** Karte „Erstgespraeche von der Verkaufsseite" im AI-Influenza-Tab mit offen/erledigt, Paketwunsch, Wunschzeitraum, Lead-Score und „Als erledigt markieren".
- **Ehrliche Grenzen:** kein Kalender-Sync, keine Slot-Buchung, kein Bestaetigungsversand, kein Captcha (nur Honeypot plus bestehender Rate-Limit-Guard). Dokumentiert in `docs/2026-11-06_AI_INFLUENZA_ERSTGESPRAECH_ANFRAGE.md`.
- **Belegt durch:** 16 neue Tests (`tests/ai-influenza-intro-request.test.ts`), Gesamtsuite 445 Dateien / 3439 Tests gruen, `tsc --noEmit` ohne Fehler, Server-Build erfolgreich.

## 02.11.2026 — v2.8.6 (APK) · Phase 7 / v2.8.0 (Release-Plan): AI Influenza Team

> Versionshinweis: der Android-Build-Workflow inkrementiert die Patch-Version gegenüber
> der zuletzt gebauten APK (`scripts/next-release-version.mjs`). Angefragt war `2.8.0`,
> gebaut wurde `2.8.6` (versionCode 20806). Tag und Release tragen deshalb `v2.8.6`.


- **Neue Business-Unit:** AI Influenza Team als integrierte KI-Agentur in CyberSarah Control Center.
- **3 Servicepakete:** Starter 299 €/Monat, Growth 999 €/Monat, Business 2.499 €/Monat; Preise ausdrücklich als zu validierende Start-Hypothesen.
- **8 spezialisierte Agenten:** CEO/Orchestrator, Market Intelligence, Lead Discovery, Sales & Conversion, Content Production, Video & Creative Studio, Customer Success, Revenue & Profit Optimizer.
- **Persistenter Kundenprozess:** B2B-CRM auf `b2b_network_nodes`, Aufträge/Tasks/Events auf `revenue_jobs`, bestehende Draft-/Publishing-Queues für Freigabe und Auslieferung.
- **Stripe:** Authentifizierter Paket-Checkout + Kundenportal; echte Aufträge werden ausschließlich über signaturverifizierte Stripe-Subscription/Webhook-Ereignisse auf `paid` gesetzt. Bezahlt-Revenue wird nur aus verifizierten paid Invoices in der Attribution erkannt.
- **Compliance:** Opt-outs, öffentliche Quellen und Kontaktbasis werden gespeichert; automatische Werbenachrichten bleiben verboten. Externe Sends/Publishing/Verträge/Geldaktionen bleiben freigabegesteuert.
- **Content & Video:** Paket-Delivery erzeugt kundenbezogene, freigabepflichtige Content-/Video-Skripte über den bestehenden LLM-/Draft-Pfad; vorhandene Media-Pipeline rendert Video weiterhin nur nach ausdrücklicher Freigabe.
- **Mobile UI:** eigener AI-Influenza-Team-Bereich im Cyber-Neon/Aurora-Stil mit Paketkatalog, Revenue/Lead/Order-KPIs, Agententeam, Stripe/Portal und Profit-Analytics.
- **Profit Truth:** Revenue aus verifizierten Stripe-Invoice-Events; Kosten separat in `revenueCostEvents`; Deckungsbeitrag/Marge werden daraus berechnet, nicht aus Paketlistenpreisen.
- **QA:** vollständige test-only Customer Journey ohne Live-Zahlung oder externen Versand; Release erst nach grüner CI/Gitleaks/Postgres/Build/Render/APK-Pipeline.
- **Kostenmessung je Auftrag (neu, Sprint 2):** `lib/ai-influenza-cost-logic.ts` rechnet den LLM-`usage`-Block in Cent und bucht ihn als `revenueCostEvents` mit deterministischem Event-Key; `unique(event_key)` macht Wiederholungsläufe idempotent. Unbekanntes Modell oder fehlender Verbrauch ergibt bewusst *keine* Zahl.
- **Echter Datenbank-Nachweis (neu, Sprint 2):** `scripts/test-ai-influenza-order-flow-postgres.ts` fährt den Lebenszyklus Kunde → Auftrag → Tasks → Renewal gegen echtes PostgreSQL im CI-Job „PostgreSQL Publishing Multi-Worker Gate" (DB `influenza_ci`) und belegt dabei zwei Schutzregeln: sensible Schritte blockieren ohne Freigabe, `paid` ist für echte Aufträge ohne Stripe-Event gesperrt.
- **Tages-Autopilot (neu, Sprint 3):** `runControlCenterAutopilot` führt einen AI-Influenza-Schritt aus. Er schaltet nur Schritte weiter, die der bestehende Guard ohne Freigabe erlaubt; alles andere wird als „wartet auf Freigabe" gemeldet. Fehler eines Auftrags beenden den Lauf nicht.
- **Zehn Dashboard-Ansichten (neu, Sprint 7):** Revenue, Agent Team, Lead Pipeline, Kunden, Content Factory, Campaign Manager, Stripe & Subscriptions, Profit Analytics, Autopilot Control Center, System Health & QA sind als navigierbare Ansichten umgesetzt; admin-pflichtige Ansichten sind gesperrt. `Campaign Manager` zeigt bewusst keine Zahlen, weil dafür noch keine Datenquelle existiert.
- **Belegt durch:** PR #188 (Audit/Plan), #189 (Kostenmessung), #190 (Postgres-Nachweis), #191 (Autopilot), #192 (Dashboard) — jeweils mit grüner CI, Gitleaks und Postgres-Gate auf `main`.
- **Nicht belegt und nicht behauptet:** echte Zahlungen, echte Kunden, Umsatz. Die Paketpreise bleiben Start-Hypothesen; Geschäftserfolg wird separat gemessen.

## 03.10.2026 — Postinstall-Inline-Hotfix: Vollständig inline postinstall-Hook für Docker-Layer-Builds

- **Vollständig inline postinstall-Hook:** `package.json` (`postinstall`) verwendet nun ein inline `node -e` Konstrukt: `"node -e "const fs=require('fs');if(fs.existsSync('workspace-service/package.json')){require('child_process').execSync('npm --prefix workspace-service install --omit=dev --no-audit --no-fund',{stdio:'inherit'})}else{console.log('[postinstall] workspace-service nicht vorhanden - skip (Docker-Layer)')}""`
- **Problem & Root Cause:** Der Docker-Build im Render-Deploy kopiert im initialen Layer NUR `package.json` und `package-lock.json` (`COPY package.json package-lock.json ./`) vor `RUN npm ci`. Das Ausführen einer externe Skript-Datei wie `scripts/postinstall-workspace-deps.mjs` scheiterte mit `MODULE_NOT_FOUND`, da das `scripts/` Verzeichnis in dieser Docker-Layer noch nicht vorhanden war.
- **Lösung:** Der `postinstall`-Hook in `package.json` ist nun vollkommen inline und referenziert KEINE Datei außerhalb von `package.json`. Er prüft inline via Node `fs.existsSync`, ob `workspace-service/package.json` existiert, und führt nur dann die Installation in `workspace-service` aus. Fehlt der Ordner (Docker-Layer), wird der Schritt sauber übersprungen.
- **Verifizierung:**
  1. Root-Install (`rm -rf node_modules workspace-service/node_modules && npm ci && npx vitest run`): 311 Testdateien / 2354 Tests 100% grün, `npx tsc --noEmit` 0 Fehler. `workspace-service/node_modules` wird automatisch mitinstalliert.
  2. Docker-Layer-Simulation (NUR `package.json` + `package-lock.json` in neuem Ordner): `npm ci` erreicht Exitcode 0 (Inline-Hook no-oppt mit Meldung).
  3. Dockerfile unverändert.

## 03.10.2026 — Render-Build-Fix: Existenz-toleranter postinstall-Hook für Docker-Layer-Builds

- **Existenz-toleranter postinstall-Hook:** `scripts/postinstall-workspace-deps.mjs` erstellt und `package.json` (`postinstall`) auf das Skript umgestellt.
- **Problem & Diagnose:** Der Docker-Build des Produktiv-Backends (Render) schlug fehl (`npm error ENOENT /app/workspace-service/package.json`), weil im initialen Docker-Layer (`COPY package.json package-lock.json ./`) das Verzeichnis `workspace-service/` noch nicht existiert.
- **Lösung:** Das Skript prüft vor der Ausführung von `npm --prefix workspace-service install --omit=dev --no-audit --no-fund`, ob `workspace-service/package.json` existiert. Fehlt die Datei (z. B. im Docker-Layer-Build), wird sauber no-op ausgeführt (Exitcode 0). Existiert die Datei (z. B. nach normalem `npm ci` im Repository-Root), werden die Workspace-Abhängigkeiten wie bisher automatisch mitinstalliert.
- **Verifizierung:**
  1. Frisch im Root (`rm -rf node_modules && npm ci && npx vitest run`): 311 Testdateien / 2354 Tests 100% grün, `npx tsc --noEmit` 0 Fehler.
  2. Docker-Layer-Simulation: In isoliertem Ordner mit nur `package.json` + `package-lock.json` verläuft `npm ci` fehlerfrei mit Exitcode 0 (postinstall skipped).
  3. Dockerfile bleibt unverändert.

## 02.10.2026 — Abschluss-Fixes: Root-Testlauf-Konsistenz, /api/ready Commit-SHA & Web-Export-Smoke APK-Fix

- **Root-Testlauf-Konsistenz (Fix 1):** `postinstall`-Script in root `package.json` hinterlegt (`npm --prefix workspace-service install --omit=dev --no-audit --no-fund`). Nach Standard `npm ci` im Root laeuft `npx vitest run` ohne manuelle Zusatzschritte komplett gruen durch.
- **Deployed Commit-SHA & Uptime in /api/ready (Fix 2):** `/api/ready` um `gitCommitSha` (aus ENV-Variablen wie `GIT_COMMIT_SHA`, `RENDER_GIT_COMMIT`, `GITHUB_SHA` oder local Git CLI) und `deployedAt` erweitert. Ohne verfuegbare SHA-Quelle wird ehrlich `null` mit `gitCommitShaReason` geliefert statt eine Faeled/Dummy-SHA zu fingieren.
- **Web-Export-Smoke & APK-Build (Fix 3):** `scripts/web-export-smoke.mjs` robust gemacht: happy-dom `removeChild` DOMExceptions gefangen & in `HARNES_NOISE` gefiltert, Polling/Retry-Warteschleife fuer DOM-Mount & Login-Screen-Erkennung (`/CYBERSARAH|Control Center/i` und `/Willkommen zurück|Anmelden|Login/i`), klare Diagnose-Meldung bei transienten Netzwerkproblemen bei Live-App-Pruefung. Echte Differenzierung: Login-Screen rendert im statischen Web-Export vollstaendig und real gruen.
- **Tests & Typen:** Unit-Tests in `tests/ready-endpoint-deployment-info.test.ts` ergaenzt. `npx tsc --noEmit` fehlerfrei.

## 30.09.2026 — Sprint 383: Abschluss-Validierung alles grün (Serie J — Batch 20)

**Validierungsergebnisse (alle belegt):**

| Komponente | Status | Beleg |
|---|---|---|
| Suite | grün | 2.331 passed, 3 skipped (2.334) in 305 Dateien (CI aad9cfc) |
| tsc --noEmit | grün | CI aad9cfc, tsc-Schritt erfolgreich |
| npm run build | grün | CI aad9cfc, AUDIT_MESSAGE bestätigt |
| CI | grün | CyberSarah Control Center CI: completed/success (aad9cfc) |
| Gitleaks | grün | Gitleaks Secret Scan: completed/success (aad9cfc) |
| Render-Deploy | grün | CyberSarah Deploy & Sync Secrets: completed/success (aad9cfc) |
| Live-Health | grün | {ok:true} HTTP 200 (app.cybersarah-ki.com) |
| E2E 373 live | grün | Diagnose Admin-Rollen 4/4 PASS (Login, Session, Kampagnen-Brücke, Draft-Queue) |
| Uptime-Wächter | grün | completed/success (aad9cfc) |
| APK-Builds | grün | v2.6.1-apk (Sprint 380): admin.apk 7,9 MB, dev.apk 9,3 MB, release.aab 7,7 MB, signiert |
| Release | grün | v4.2.1 veröffentlicht mit APK-Assets (Sprint 381) |

**Revenue-Fazit (ehrlich):** Bisher kein echter Umsatz. Die Revenue-Maschinerie ist live verifiziert (Pricing → Upgrade → Checkout-Gate → Stripe-Webhook-Enforcement → Entitlements), aber es wurden keine echten Zahlungen ausgelöst und keine echten Kunden akquiriert. Echter Umsatz entsteht erst mit echten Nutzern — nicht simuliert.

**Offene Owner-Handoffs:**
- APK-Gerätetest auf physischem Gerät (admin.apk / dev.apk aus Release v4.2.1).
- Play-Store-Einreichung gemäß docs/PLAY_STORE_SUBMISSION_GUIDE.md.
- Echte Kunden und erster echter Umsatz (Funnel: Ideen → Kampagnen-Brücke → Freigabe → Publishing ist live; HITL-Freigabe beim Owner).

## 29.09.2026 — Sprint 384: Skills-Einstellungs-Seite (/settings/skills)

- **Sprint 384 (Skills-Einstellungen)**: Eigene Route `app/settings/skills.tsx` zur zentralen Verwaltung der drei Superagent-Skills (Agent-Vorschläge, Code-Diff-Prüfung, CI-Qualitätsprüfung): Status-Karte mit aktivem Zähler, Einzel-Toggles mit Beschreibung und Aktiv-Status, Sammelaktionen „Alle aktivieren“/„Alle deaktivieren“ sowie Erklaerkarte zum Verhalten deaktivierter Skills. Persistenz ueber den gemeinsamen Schluessel `cybersarah.skill-preferences.v1` — dieselbe Auswahl wie die Schnell-Toggles im Optimizer-Chat, Aenderungen wirken sofort ueberall. Neue Einzelquelle `lib/skill-catalog.ts` (Label, Beschreibung, Icon, Akzent) ersetzt die hartkodierte Label-Liste im Agent-Tab (`enabledSkillLabels`); `tests/skill-catalog.test.ts` (5 deterministische Tests). Einstiegspunkte: neue FÄHIGKEITEN-Sektion auf dem Einstellungs-Screen und „Skills in den Einstellungen verwalten“-Link im Tools-Menü des Optimizer-Chats. Nav-Drawer zeigt /settings/skills korrekt als aktiv (Prefix-Resolution auf /settings). Die ausfuehrbare Agent-Skill-Registry (lib/agent-skill-registry-logic.ts) bleibt davon unberuehrt — sie verwaltet Backend-Skill-Definitionen, nicht die Chat-Praeferenzen.

## 28.09.2026 — Sprint 382: 100-Sprint-Bilanz (ehrlicher Bericht)

- **Sprint 382 (100-Sprint-Bilanz)**: Ehrliche Bilanz der Sprints 284–381 in `docs/2026-09-28_100_SPRINT_BILANZ.md`: 98/100 Sprints real umgesetzt (je CI+Gitleaks grün), Tests 1.560 → 2.329 (301 Dateien), Releases v2.6.1-apk + v4.2.1, 348 Commits seit v4.2.0. Nicht erreicht / nicht agenten-machbar ehrlich benannt: kein echter Umsatz bisher (Maschinerie live verifiziert, Zahlungen brauchen echte Kunden — nicht simuliert), APK-Gerätetest und Play-Store-Einreichung als Owner-Handoffs, Live-Deploy-Abgleich in Sprint 383 offen.

## 28.09.2026 — Sprint 381: Release v4.2.1 (Serie J — Batch 20)

- **Sprint 381 (Release)**: Ehrliche Versionsnummer per `lib/release-version-logic.ts` ermittelt (hoechster bestehender Release-Tag v4.2.0 -> v4.2.1, Plan-Angabe v2.6.0 war ueberholt). Tag `v4.2.1` auf Commit a6c25a6 gesetzt, Release veroeffentlicht: https://github.com/niknight1403/CyberSarah-Control-Center/releases/tag/v4.2.1 mit Notes aus CHANGELOG + echten Commits (Serie I + Serie J, 348 Commits seit v4.2.0, 2.329 Tests in 301 Dateien).
- **Assets**: Die drei APK/AAB-Artefakte aus Sprint 380 (v2.6.1-apk) als Release-Assets angehaengt: admin.apk 7,9 MB, dev.apk 9,3 MB, release.aab 7,7 MB.
- **Release-Workflow**: 'CyberSarah Control Center Release' durch Tag-Push ausgeloest und gruen abgewartet.

## 28.09.2026 — Sprint 379: Staging-Smoke + Revenue-Maschinerie live verifiziert

**Was real umgesetzt wurde:**
- Produktion-Rollout auf b6cc965 (PR #44 Revenue OS + AI Influencer Engine integriert).
- Live-Smoke 14/14 gruen gegen https://app.cybersarah-ki.com:
  - Unauth: Health ok, 401-Gates auf account.me/billing/campaignBridge/draftEngine, 403 auf ops.overview (admin-gated), tRPC-Router erreichbar, Stripe-Webhook weist unsignierte Events ab (400).
  - Auth (Admin): Login→Session→Deep-Health (10 Komponenten, DB+Neon ok), Billing-Status (subscription/customerConfigured/adminGranted/tier/entitlements), Checkout-Gate (Admin erhaelt FORBIDDEN), Draft-Queue lesbar.
- Sprint 373 E2E-Live: 4/4 PASS (Login, Session, Kampagnen-Bruecke, Draft-Queue).
- Admin-Seeding zur Synchronisierung des produktiven Passworts (war seit 22.09. nicht mehr gelaufen).
- Tests: 2.309 → 2.329 (+20), 304 Testdateien. tsc+build gruen. CI+Gitleaks+Deploy gruen auf b6cc965.

**Ehrliche Grenzen:**
- Keine echten Zahlungen ausgeloesst (Admin-Checkout-Gate gibt FORBIDDEN). Revenue-Maschinerie bis zur Checkout-Session-Erstellung verifiziert, nicht bis zum echten Zahlungsabschluss.
- Draft-Queue: content=0 Eintraege (Test-Entwurf aus Sprint 373 wurde verarbeitet oder ist in anderer Gruppe).


## 27.09.2026 — Sprint 382: Evidenzbasierte Abschlussbilanz (Batch 20 noch offen)

- PR #44 und #47 integriert; GitHub CI und Gitleaks auf main `e5a456b` erfolgreich.
- Release-Gates 379–381 und 383 **nicht** als grün erklärt: Render-Live-Deploy älter als Integration; ältere v2.6.0-APKs ohne aktuellen Build-/Gerätenachweis; Revenue-Readiness mit Stripe TEST und OpenAI UNAVAILABLE; separater Revenue-Render-Deploy zuletzt fehlgeschlagen.
- Verbindliche Prüfkriterien und Quellen: `docs/2026-09-27_SPRINTS_379-383_RELEASE_EVIDENCE.md`. Kein erfundener Produktions- oder Android-Test.

## 28.09.2026 — Sprint 380: APK-Final (Serie J — Batch 20)

- **Sprint 380 (APK-Final)**: Beide APK-Varianten aus Commit 9fad760 gruen gebaut (GitHub-Workflow 'Build Android APK', Run 36379684288): Entwicklungs-APK (Debug) und Admin-APK (Release, apksigner-verifiziert) plus signiertem Release-AAB (jarsigner-verifiziert). Release `v2.6.1-apk` veroeffentlicht mit Assets: `CyberSarah-ControlCenter-v2.6.1-admin.apk` (7,9 MB), `CyberSarah-ControlCenter-v2.6.1-dev.apk` (9,3 MB), `CyberSarah-ControlCenter-v2.6.1-release.aab` (7,7 MB) — Serie-G-Budget 25 MB deutlich eingehalten.
- **Kernfluege**: `scripts/web-export-smoke.mjs` ehrlich erweitert und gruen: DOM-Mount des Expo-Web-Exports (happy-dom), echte Login-Screen-Pruefung (Header + Prompt im DOM), Kern-Navigation (Tab-Routen im Bundle + Nav-DOM), Live-App-Pruefung gegen https://app.cybersarah-ki.com (Health, HTML, tRPC-Gates) — kein Fake-Pass.
- **Offener Owner-Handoff**: APK-Geraetetest auf physischem Geraet (Installation, Startzeit-Messung) bleibt beim Owner — nicht simuliert.

## 26.09.2026 — Sprints 374–378: Serie J: Finale (Batch 19)

- **Sprint 374 (Volle Regression + Test-Lücken)**: Platzhalter-Sweep Audit (`lib/sprint-374-regression-logic.ts`), Abdeckungsanalyse kritischer Kernpfade (Auth, Billing, Publishing, Kampagnen, tRPC, Drafts) und automatisierte Regressions-Gesundheitsprüfungen.
- **Sprint 375 (Performance-Pass)**: Latenz-Messung (`lib/performance-pass-logic.ts`) für P50/P90/P95/P99, Hotpath-Erkennung mit Auswirkungsscores, SLA-Konformitätsprüfung (Target P95 < 200ms) und In-Memory LRU/TTL Cache.
- **Sprint 376 (Doku-Pass)**: Doku-Strukturaudit (`lib/documentation-pass-logic.ts`), Prüfung relativer Markdown-Linkintegrität inklusive Pfadnormalisierung und Berechnung des Doku-Abdeckungsgrads für alle Sprint-Bereiche.
- **Sprint 377 (CHANGELOG-Vollständigkeit seit 284)**: Parsing und Audit (`lib/changelog-completeness-logic.ts`) aller Sprint-Sektionen von 284 bis 378, Verifikation von Lückenlosigkeit und Append-Integritätsprüfungen gegen Löschen historischer Daten.
- **Sprint 378 (Security-Final)**: Serie-E Sicherheits-Audit (`lib/security-final-audit-logic.ts`) für RLS-Policies aller Datenbanktabellen, Geheimnis-Hygiene in Umgebungsvariablen, Rate-Limiting-Deckung und gewichtete Security Compliance Reports.
- **Verifikation**: 17 neue deterministische Tests (insgesamt 2.309 Tests in 301 Testdateien 100% grün), `npx tsc --noEmit` 0 Fehler.

## 26.09.2026 — Sprints 369–373: Serie I Rest + Abschluss (Agent-Intelligenz — Batch 18)

- **Sprint 369 (Fortschritts-Berichte)**: Verfolgung mehrstufiger und langlaufender Agenten-Aufgaben (`lib/agent-progress-report-logic.ts`) mit Prozentfortschritt, Zeitschätzungen basierend auf historischen Schrittdurchschnitten und automatischer Inaktivitäts-Erkennung (`stalled`).
- **Sprint 370 (Qualitäts-Tore)**: Zweiseitige Qualitäts-Tore (`lib/agent-quality-gate-logic.ts`) mit Pre-Execution-Prüfung von Eingabedaten, Werkzeugverfügbarkeit und Kontextauslastung sowie Post-Execution-Verifikation von Ergebnissen, Schema-Konformität und Fehlerfreiheit.
- **Sprint 371 (Misserfolg-Analyse)**: Automatische Fehlerklassifizierung (`lib/agent-failure-analysis-logic.ts`) in strukturierte Kategorien (`rate_limit`, `timeout`, `token_limit`, `context_overflow`, `invalid_args`, `external_api`, `permission_denied`, `logic_error`, `unknown`), Ermittlung von Wiederholbarkeit und differenzierten Wiederherstellungsstrategien.
- **Sprint 372 (Provider-Rotation v2)**: Dynamische Provider-Auswahl und -Rotation (`lib/provider-rotation-v2-logic.ts`) basierend auf Live-Metriken für Kosten, Latenz, Fehlerquote, Qualitäts-Scores und Feature-Support (Function Calling, Vision, JSON-Schema) mit automatischer Deaktivierung bei Ausfällen.
- **Sprint 373 (Serie-I-Abschluss)**: Cross-Validierung aller 10 Sprints der Serie I (`lib/serie-i-validation-logic.ts`) mit automatisiertem Prüfbericht (100% grün, 10/10 Module verifiziert).
- **Verifikation**: 18 neue deterministische Tests (insgesamt 2.292 Tests in 296 Testdateien 100% grün), `npx tsc --noEmit` 0 Fehler.

## 26.09.2026 — Sprints 364–368: Serie I (Agent-Intelligenz — Batch 17)

- **Sprint 364 (Prompt-Versionierung + A/B-Vergleichsmetrik)**: Verwaltung von Prompt-Varianten (`lib/prompt-versioning-ab-logic.ts`), Erfassung von Ausführungsmetriken (Erfolgsrate, Qualitäts-Score, p95 Latenz, Token-Verbrauch) und statistischer A/B-Evaluierung mit ehrlichen Stichproben-Schwellenwerten (`evaluateABTest`) sowie deterministischem Traffic-Splitting per Hash-Seed.
- **Sprint 365 (Selbst-Kritik-Schritt)**: Deterministische Selbstkritik-Logik (`lib/agent-self-critique-logic.ts`) zur Überprüfung von Agenten-Lösungen gegen vorgegebene Akzeptanzkriterien vor Task-Abschluss. Generiert strukturierte Kriterien-Auswertungen, Qualitäts-Scores und konkrete Nachbesserungs-Instruktionen bei Verfehlungen.
- **Sprint 366 (Werkzeug-Auswahlstatistik)**: Messung der Werkzeug-Nutzung (`lib/tool-usage-stats-logic.ts`) mit Aufrufzählung, Erfolgsraten, Latenzen und Inaktivitätszeiträumen. Erzeugt ehrliche Bereinigungspläne (`generatePruningPlan`) zur Deaktivierung ungenutzter Nicht-Kern-Werkzeuge ("Nie-Nutzung"), während geschützte Kern-Werkzeuge (z. B. `bash`, `read_file`) garantiert unberührt bleiben.
- **Sprint 367 (Gedächtnis-Konsolidierung v2)**: Erweiterte Gedächtnis-Konsolidierung (`lib/agent-memory-consolidation-v2-logic.ts`) mit automatischer Kategorisierung (`UserPreference`, `ProjectRules`, `SystemArchitecture`, `EphemeralTaskState`), Duplikat-Bereinigung und konfliktfreier Zusammenführung zugunsten nutzerbestätigter/neuerer Fakten sowie automatischem Verfall alter flüchtiger Zustände.
- **Sprint 368 (Aufgaben-Zerlegung)**: Zerlegungs-Engine (`lib/task-decomposition-logic.ts`) für komplexe Hauptziele in prüfbare Teilschritte mit expliziten Abhängigkeiten, Akzeptanzkriterien und topologischer Ausführungsreihenfolge. Bietet Fortschrittsverfolgung und automatische Blockade-Propagierung bei Fehlern sowie ehrliche Rückfragen bei vagen Zielformulierungen.
- **Verifikation**: 22 neue deterministische Tests (insgesamt 2.274 Tests in 291 Testdateien 100% grün), `npx tsc --noEmit` 0 Fehler.

## 25.09.2026 — Sprint 374: Volle Regression + Test-Lücken schließen (Serie J)

- **Platzhalter-Sweep (Owner-Gebot)**: Systematischer Audit über `app/`, `components/`, `lib/`, `server/` auf TODOs/FIXMEs, Dummies, Mocks und Platzhalter. Allen Fundstellen echt gelöst oder als ehrlichen Systemzustand ausgezeichnet (z.B. tRPC Router Clean-up in `server/routers.ts`, sicherer Callback-Origin in `app/oauth/callback.tsx`, saubere System-Startup-Logs im Admin Log Viewer `lib/admin-log-viewer-logic.ts`, ehrliche Template-Limit-Beschreibungen in `lib/template-gallery-logic.ts`). Null nutzer- oder produktionssichtbare Platzhalter verbleiben.
- **Volle Regression**: Vitest-Suite über alle 286 Testdateien ohne Flakes oder Zeitabhängigkeiten deterministisch ausgeführt.
- **Kritische Pfade & Test-Lücken (`tests/sprint-374-regression-and-gaps.test.ts`)**: 16 neue deterministische Tests für die 6 kritischen Kernpfade der App:
  1. Auth / Session: Gate-Phase-Determinismus (`resolveAuthGate`) & `SecureSessionStore`-Persistenz/Löschung
  2. Billing / Quota: Fair-Use Tageslimit (`evaluateChatQuota`) & Tier-Entitlements / Admin `QUOTA_EXEMPT`
  3. Publishing Queue: Status-Invarianten (`PUBLISHING_STATUSES`)
  4. Kampagnen-Brücke: Autonome Ideen-zu-Brief-Planung (`planCampaignBridges`) & Budget-Stopps
  5. tRPC Router: Prozeduren-Vollständigkeit (`appRouter` sub-routers)
  6. Draft Engine: Kapazitätsgrenzen (`DRAFT_MAX_PENDING_PER_KIND`) & Payload-Validierung (`validateDraftPayload`)
- **Verifikation**: 16 neue deterministische Tests (insgesamt 2.252 Tests in 286 Dateien), `tsc --noEmit` grün, `npm run build` grün.

## 25.09.2026 — Sprint 373: Login-Gate beim App-Start + autonome Ideen→Influencer-Kampagnen-Bruecke

- **Login-Bereich als App-Einstieg**: Neuer Screen app/login.tsx (Login + Registrierung, reale account-Router-Mutations, Session-Token via _core/auth); Auth-Gate (lib/auth-gate-logic.ts, rein + getestet) in (tabs)/_layout.tsx — Login hat Vorrang vor dem einmaligen Onboarding, kein Login-Flackern fuer Angemeldete (Phase "loading" bis die Session-Abfrage entschieden ist)
- **Autonome Kampagnen-Bruecke (kostenlos, nacheinander)**: lib/campaign-bridge-logic.ts leitet aus offenen Inbox-Ideen Kampagnenziel (Keyword-Inferenz), Thema und via Reichweiten-Engine (Sprint 364) Fokus-Persona + Plattform ab — pro Zyklus max. 2 Briefs, sequenziell, Budget gegen die content-Freigabe-Queue
- **Server (server/campaign-bridge.ts + Router)**: queueFromIdeas (admin-only, Zod-validiert, max. 3 Briefs) erzeugt pro Brief echten Persona-Content im Free-Tier-LLM-Pool der Draft-Engine und legt ihn als pending-Entwurf in der Freigabe-Queue ab — LLM-Fehler/ungueltiges JSON werden ehrlich uebersprungen, nie ein Fake-Entwurf; parseLlmJson/insertPendingDraft der Draft-Engine wiederverwendet (nur exportiert)
- **Ledger (lib/campaign-bridge-ledger.ts)**: verbrueckte Ideen-IDs persistent + idempotent — kein Doppel-Brief auch nach App-Neustart; korrupte Daten werden verworfen und gemeldet, nie still repariert
- **Admin-Autonomie nach Login**: useAutonomousCampaignBridge laeuft still auf jedem Screen (via useAdminFullIntegration, 2-Minuten-Zyklen) — Ideen fliessen vollautonom ins Influencer-Marketing; HITL bleibt: veroeffentlicht wird erst nach menschlicher Freigabe (Sprint-346-Regel), die Idee selbst bleibt unangetastet in der Inbox (Sprint-242-Regel)
- **Verifikation**: 24 neue deterministische Tests (Gate-Phasen, Ziel-Inferenz, Thema-Bau, Zyklus-Limits, Budget, Ledger-Roundtrip/-Korruption), Gesamt gruen, tsc --noEmit gruen; Live-Verifikation gegen app.cybersarah-ki.com nach Deploy

## 25.09.2026 — Sprint 371: tRPC-Vollintegration — agents-, system- und revenue-Router

- **Bestandsaufnahme**: tRPC-Kern (server/_core/trpc.ts mit superjson, Rate-Limit-Guard, protected/adminProcedure), Express-Mount (/api/trpc), Frontend-Client (lib/trpc.ts mit httpBatchLink + Session-Header) und alle Abhängigkeiten (@trpc/server/client/react-query ^11.18.0, @tanstack/react-query, zod) waren bereits vorhanden — der Sprint schließt die im Arbeitsplan fehlenden Router
- **agents-Router (neu)**: getStatus (Agenten des Nutzers inkl. Live-Telemetrie: gepufferte Loop-Events, Live-Abonnenten, Status-Zusammenfassung), control (Zod-validiert: activate/pause/archive auf den super_agent_status-Enum, strikt nutzer-gescoped — fremde IDs sind NOT_FOUND, Aktivierung toucht lastActiveAt), getLogs (Replay des Session-Telemetrie-Bus ab sinceEventId, Limit-Clamp 1..240, Ownership-Check gegen die Agenten-Liste)
- **system.getResourceUsage (neu)**: admin-gateder ehrlicher Prozess-Snapshot — Memory (rss/heap), CPU-Zeit, Uptime, Load-Averages, Node-Version; keine Netzaufrufe, keine Fake-Werte
- **revenue-Router (neu)**: getMetrics kombiniert Kontometrie des Control Centers (Plan/Verbrauch/Credits, Sprint-144-Admin-Elite-Garantie bleibt wirksam) mit dem read-only Revenue-OS-Snapshot — nur fuer Admins; ohne REVENUE_OS_DATABASE_URL ehrlicher not-configured-Zustand
- **Verifikation**: 6 neue Logik-Tests (Aktions-Mapping, Status-Aggregation, Telemetrie-Sicht, ISO-Serialisierung, Limit-Clamp), Gesamt 2.212 Tests gruen (282 Dateien), tsc --noEmit gruen

## 25.09.2026 — Sprint 370: X-OAuth2-Auto-Refresh — Live-Modus haelt dauerhaft

- **Token-Rotations-Persistenz (Migration 0012)**: Neue Tabelle platform_tokens speichert den aktuell gueltigen X-Tokensatz — X rotiert bei JEDEM Refresh den Access- UND Refresh-Token, deshalb ist Env nur der Bootstrap (X_PUBLISH_TOKEN/X_REFRESH_TOKEN) und die DB die Quelle der Wahrheit
- **Automatischer Refresh (Sprint 370)**: resolveXToken frischt den Access-Token 10 Minuten vor Ablauf selbst nach (grant_type=refresh_token, Basic-Auth aus X_CLIENT_ID/X_CLIENT_SECRET) — der Autopilot bleibt ohne manuelles Eingreifen live; fehlgeschlagene Refreshes haben einen 5-Minuten-Cooldown gegen Endpoint-Hammering
- **401-Retry im Publish-Pfad**: Ein X-Post mit abgelaufenem Token rotiert einmal frisch und sendet einmal neu — ein zweiter 401 ist ein ehrlicher Fehler, kein Blind-Retry
- **Ehrliche Fallback-Kette**: Frischer DB-Satz > Refresh > Bestands-/Env-Bootstrap-Token > Sandbox-Modus mit Grund; force-Retry akzeptiert nur ein frisches Ergebnis (kein blindes Wiederholen toter Token)
- **Deploy-Sync erweitert**: render-deploy.mjs/yml uebertragen jetzt auch X_CLIENT_ID, X_CLIENT_SECRET und X_REFRESH_TOKEN an die Render-App
- **E2E verifiziert**: 14 neue Tests (Puffer-, Cooldown-, Fallback- und Endpunkt-Fehlerfaelle gegen Mock-Token-Endpoint), 2.206 Tests gruen (281 Dateien), Typecheck gruen

## 25.09.2026 — Sprint 369: Hugging Face als KI-Provider im Deploy verdrahtet

- **Model-Router-Anbindung**: Der bestehende Model-Router (Zero-Cost + BYO) liest Hugging Face via AI_HUGGINGFACE_API_KEY/HF_TOKEN — der validierte HF-Token des Owners liegt jetzt als GitHub-Secret AI_HUGGINGFACE_API_KEY (whoami verifiziert, Account Niknight1981)
- **Deploy-Sync erweitert**: render-deploy.mjs uebertraegt jetzt optionale KI-Provider-Keys (AI_HUGGINGFACE_API_KEY, HF_TOKEN) nur bei existierendem Secret an die Render-App; render-deploy.yml reicht das GitHub-Secret an den Deploy durch
