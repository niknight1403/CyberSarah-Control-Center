import { resolveDeploymentInfo } from "../../lib/deployment-info";
import "dotenv/config";
import "./render-origin";
import express, { type NextFunction, type Request, type Response } from "express";
import compression from "compression";
import { existsSync } from "node:fs";
import path from "node:path";
import { attachAnomalyDetector } from "../self-healing";
import { startOptimizerLoop } from "../orchestrator/optimizer-loop";
import { startPublishingAutopilot, getPublishingJobCard } from "../publishing-service";
import { startChannelAutopilot } from "../channel-autopilot";
import { getInfluencerLearningLoopStatus, startInfluencerLearningLoop } from "../influencer-learning-loop";
import { buildPublishingCardPng, type IgRatioKey } from "../../lib/asset-card-logic";
import {
  isWebFallbackCandidate,
  mapUrlPathToWebFile,
  resolveWebDistDir,
} from "../../lib/static-web-logic";
import { isTruthyEnvFlag } from "../../lib/trust-proxy-logic";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { registerStorageProxy } from "./storageProxy";
import { handleRotationWebhook , initProviderAdmin } from "../provider-admin";
import { providerAdminIdSchema } from "../provider-admin-router";
import { registerRenderProxy } from "./renderProxy";
import { appRouter } from "../routers";
import { getDb } from "../db";
import { funnelCampaigns } from "../../drizzle/schema";
import { desc, eq, sql } from "drizzle-orm";
import { renderLandingHtml, type LandingFunnelPayload } from "../../lib/digistore24-launch-logic";
import { createContext } from "./context";
import {
  createLiveBillingPortalSession,
  createLiveCheckoutSession,
  createTokenPackageCheckoutSession,
  processStripeWebhook,
  StripeWebhookSignatureError,
} from "../billing";
import { sdk } from "./sdk";
import { createSecurityMiddleware } from "./security";
import { handleDigistore24Ipn } from "../digistore24-ipn";
import { syncDigistore24Commissions } from "../digistore24-api";
import { resolveDigistore24IpnSecrets } from "../../lib/digistore24-ipn-config";
import { conversionEvents } from "../../drizzle/schema";
import { runProductAutopilot, productAutopilotStatus } from "../product-autopilot";
import { resolveXToken, xTokenDiagnostics } from "../x-token-service";
import { retryFailedJobsControlled } from "../publishing-retry-service";
import { checkDatabaseHealth } from "../db";
import { assertCoreSchemaOnStartup, checkCoreTables } from "../schema-health";
import { runOutreachCycle } from "../outreach-worker-service";
import { optOutEmail, optOutLeadNode } from "../outreach-optout-service";
import { readinessSchemaBlock } from "../../lib/schema-health-logic";
import { checkEmailDomain } from "../email-domain-health";
import { readinessEmailBlock } from "../../lib/email-domain-logic";
import { restoreRouterState } from "../model-router";
// Sprint 196 — Autonomer Route-Rotations-Agent (Gratis-Kette, Admin-Vollzugriff).
import { restoreRouteRotationState } from "../route-rotation-agent";
import { runDraftEngine } from "../draft-engine";
import { resolveUncertainPublishing } from "../publishing-auto-resolution";
import { runRevenueAutopilot } from "../revenue-autopilot";
import { runControlCenterAutopilot } from "../control-center-autopilot";
import { redactAutopilotLog } from "../../lib/autopilot-log-safety";
import { metricsHandler, requestMetricsMiddleware } from "./observability";
import {
  buildRuntimeStatusSnapshot,
  filterRuntimeLogs,
} from "../../lib/live-status-logic";
import {
  getRuntimeLogs,
  installRuntimeLogger,
  subscribeRuntimeLogs,
} from "../runtime-logger";
import { agenticLoopTelemetryBus } from "../agentic-loop-telemetry";
import { isValidLoopSessionId } from "../../lib/agentic-loop-telemetry-logic";
import { registerAgentforgeTelemetryRoutes } from "../agentforge-telemetry";
import { registerApiV1Routes } from "../api-v1";
import { registerObservabilityHub } from "../observability-hub";
import { revenueLoopHistory, runRevenueLoopIteration } from "../revenue-loop-orchestrator";

async function requireBillingUser(req: express.Request, res: express.Response) {
  try {
    return await sdk.authenticateRequest(req);
  } catch {
    res.status(401).json({ error: "Authentifizierung erforderlich." });
    return null;
  }
}

async function startServer() {
  const app = express();
  const startedAt = Date.now();
  const server = createServer(app);

  // Erst pruefen, ob die Kerntabellen existieren, dann Bedienung annehmen.
  // Fehlende Tabellen kosten sonst still Anfragen und Zahlungen: der Fehler
  // landet im Request, nicht im Deploy.
  await assertCoreSchemaOnStartup();

  app.set("trust proxy", isTruthyEnvFlag(process.env.TRUST_PROXY));
  // Komprimiert das große Expo-Web-Bundle und CSS/JSON vor der Auslieferung.
  // Die Startup-Shell bleibt inline und erscheint bereits vor diesem Download.
  app.use(compression({ threshold: 1024 }));
  app.use(createSecurityMiddleware());
  app.use(requestMetricsMiddleware);

  app.post(
    "/api/billing/stripe/webhook",
    express.raw({ type: "application/json" }),
    async (req, res) => {
      try {
        const result = await processStripeWebhook(
          req.body as Buffer,
          req.header("stripe-signature"),
        );
        res.status(200).json(result);
      } catch (error) {
        console.error(
          "[Stripe] Webhook-Verarbeitung fehlgeschlagen:",
          error instanceof Error ? error.message : "Unbekannter Fehler",
        );
        // Signatur-Fehler: 400 (Stripe kann dieses Event nie liefern).
        // Verarbeitungs-Fehler: 500 — Stripe wiederholt die Zustellung.
        if (error instanceof StripeWebhookSignatureError) {
          res.status(400).json({
            error: "Webhook-Signatur ungültig.",
          });
          return;
        }
        res.status(500).json({
          error: "Webhook-Verarbeitung vorübergehend fehlgeschlagen — Stripe wird erneut zustellen.",
        });
      }
    },
  );

  app.post("/api/billing/stripe/checkout", async (req, res) => {
    const user = await requireBillingUser(req, res);
    if (!user) return;
    try {
      res.status(201).json(await createLiveCheckoutSession(user));
    } catch (error) {
      console.error(
        "[Stripe] Checkout konnte nicht erstellt werden:",
        error instanceof Error ? error.message : "Unbekannter Fehler",
      );
      res
        .status(502)
        .json({ error: "Checkout konnte nicht vorbereitet werden." });
    }
  });

  app.post("/api/billing/stripe/token-packs/checkout", async (req, res) => {
    const user = await requireBillingUser(req, res);
    if (!user) return;
    const packId = String((req.body as { packId?: unknown; packageId?: unknown } | null)?.packId
      ?? (req.body as { packageId?: unknown } | null)?.packageId
      ?? "");
    if (!packId) {
      res.status(400).json({ error: "Feld 'packId' erforderlich.", code: "invalid_request" });
      return;
    }
    try {
      res.status(201).json(await createTokenPackageCheckoutSession(user, packId));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unbekannter Fehler";
      // Unbekanntes Paket oder fehlende Preis-ID ist ein Konfigurationsfehler,
      // kein Serverfehler: ehrlich benennen statt 502.
      const status = /Unbekanntes Token-Paket|keine Stripe-Preis-ID/.test(message) ? 400 : 502;
      res.status(status).json({ error: message, code: status === 400 ? "invalid_pack" : "checkout_failed" });
    }
  });

  app.post("/api/billing/stripe/portal", async (req, res) => {
    const user = await requireBillingUser(req, res);
    if (!user) return;
    try {
      res.status(201).json(await createLiveBillingPortalSession(user));
    } catch (error) {
      console.error(
        "[Stripe] Billing-Portal konnte nicht erstellt werden:",
        error instanceof Error ? error.message : "Unbekannter Fehler",
      );
      res
        .status(502)
        .json({ error: "Billing-Portal konnte nicht vorbereitet werden." });
    }
  });

  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));

  // Agentforge-Telemetrie: POST /api/agentforge/events,
  // POST /api/agentforge/checkpoints, GET /api/agentforge/stream
  registerAgentforgeTelemetryRoutes(app);
  // Unified read-only revenue, funnel and Prometheus observability API.
  registerObservabilityHub(app);
  // v1-API: Health, Agenten-Lauf, LLM-Kaskade, Nutzungsbericht, Onboarding.
  registerApiV1Routes(app);

  registerStorageProxy(app);
  registerRenderProxy(app);
  registerOAuthRoutes(app);

  // Sprint 155 — Autorisierter Rotations-Webhook: POST /api/provider-rotation/webhook
  // Nur mit korrektem PROVIDER_ROTATION_WEBHOOK_SECRET (Timing-sicher geprueft).
  // Nutzlast: { provider, apiKey, expiresAt? } — Antwort enthaelt NIE Voll-Keys.
  app.post("/api/provider-rotation/webhook", async (req, res) => {
    try {
      const body = req.body as { provider?: unknown; apiKey?: unknown; expiresAt?: unknown };
      const parsed = providerAdminIdSchema.safeParse(body?.provider);
      if (!parsed.success || typeof body?.apiKey !== "string" || body.apiKey.trim().length < 8) {
        res.status(400).json({ ok: false, error: "Ungültige Nutzlast — provider und apiKey (min. 8 Zeichen) sind erforderlich." });
        return;
      }
      const result = await handleRotationWebhook({
        provider: parsed.data as Parameters<typeof handleRotationWebhook>[0]["provider"],
        apiKey: body.apiKey,
        expiresAt: typeof body.expiresAt === "string" ? body.expiresAt : null,
        providedSecret: req.headers["x-rotation-secret"] as string | undefined,
      });
      res.status(result.status).json({ ok: result.ok, maskedKey: result.maskedKey, message: result.safeMessage });
    } catch {
      res.status(500).json({ ok: false, error: "Interner Fehler beim Rotations-Webhook." });
    }
  });

  // Sprint 367: App-gehostete Auto-Karten fuer Instagram-Jobs (public, da die
  // Graph-API die URL serverseitig abrufen muss). Deterministisch aus dem Job.
  app.get("/api/publishing/assets/:jobId.png", async (req, res) => {
    const jobId = Number(req.params.jobId);
    if (!Number.isInteger(jobId) || jobId <= 0) {
      res.status(400).json({ error: "Ungueltige Job-ID." });
      return;
    }
    try {
      const card = await getPublishingJobCard(jobId);
      if (!card) {
        res.status(404).json({ error: "Job nicht gefunden." });
        return;
      }
      const png = buildPublishingCardPng({ ...card, ratio: (req.query.ratio as IgRatioKey) ?? "square" });
      res.setHeader("content-type", "image/png");
      res.setHeader("cache-control", "public, max-age=86400");
      res.status(200).send(png);
    } catch (error) {
      console.error("[Publishing] Auto-Karte fehlgeschlagen:", error instanceof Error ? error.message : "unbekannt");
      res.status(500).json({ error: "Karte konnte nicht generiert werden." });
    }
  });

  // Block 2 (2026-10-21): Digistore24-IPN — Signatur-validiert, idempotent,
  // Auto-Discovery, aggregiert in affiliate_products/revenue_daily_stats.
  app.post("/api/v1/webhooks/digistore24", (req, res) => {
    void handleDigistore24Ipn(req, res);
  });

  // Digistore24-API-Sync (2026-10-21): Manuelter/Automatischer Pull der
  // Commissionen via REST-API — geschuetzt durch die IPN-Passphrase als
  // X-Sync-Key (kein offener Trigger). Idempotent wie der IPN-Pfad.
  app.post("/api/v1/webhooks/digistore24-sync", async (req, res) => {
    const acceptedKeys = resolveDigistore24IpnSecrets();
    const providedKey = (req.header("x-sync-key") ?? "").trim();
    if (!acceptedKeys.length || !acceptedKeys.includes(providedKey)) {
      res.status(401).json({ ok: false, detail: "Ungültiger Sync-Key." });
      return;
    }
    const days = Math.min(90, Math.max(1, Number.parseInt(String(req.query.days ?? "30"), 10) || 30));
    const result = await syncDigistore24Commissions(days);
    res.status(result.ok ? 200 : 502).json(result);
  });

  // Block 4 (2026-10-21): Oeffentliche Affiliate-Landingpages aus der
  // Funnel-Kampagnen-Tabelle. Nur status='live' wird ausgeliefert, alles
  // andere erhaelt 404 + noindex. HTML wird serverseitig aus dem geprueften
  // Payload gerendert und komplett escaped (kein XSS aus LLM-Texten).
  /**
   * Block-4-Performance-Tracking: Getrackter Affiliate-Klick.
   * Zaehlt den Klick und leitet mit 302 auf den Affiliate-Link weiter.
   * Nur live-Kampagnen; alles andere 404 + noindex (Ehrlichkeit statt Loop).
   */
  app.get("/landings/:slug/click", async (req, res) => {
    try {
      const db = await getDb();
      if (!db) throw new Error("Tracking-Datenbank nicht verfuegbar.");
      const slug = String(req.params.slug ?? "").slice(0, 120);
      const rows = await db.select().from(funnelCampaigns).where(eq(funnelCampaigns.slug, slug)).limit(1);
      const campaign = rows[0];
      if (!campaign || campaign.status !== "live" || !campaign.affiliateUrl) {
        res.status(404).setHeader("X-Robots-Tag", "noindex").type("html")
          .send("<!DOCTYPE html><html lang=\"de\"><head><meta charset=\"utf-8\"><title>Nicht gefunden</title></head><body style=\"font-family:sans-serif;text-align:center;padding-top:12vh;background:#080c16;color:#9aa6c2\"><h1 style=\"color:#e8ecf7\">Angebot nicht verfuegbar</h1></body></html>");
        return;
      }
      await db.update(funnelCampaigns).set({ clickCount: sql`${funnelCampaigns.clickCount} + 1` })
        .where(eq(funnelCampaigns.id, campaign.id));
      res.status(302).setHeader("Cache-Control", "no-store").setHeader("Referrer-Policy", "no-referrer-when-downgrade")
        .redirect(campaign.affiliateUrl);
    } catch {
      res.status(503).json({ ok: false, detail: "Tracking-Datenbank nicht verfuegbar." });
    }
  });

  app.get("/landings/:slug", async (req, res) => {
    try {
      const db = await getDb();
      if (!db) throw new Error("Tracking-Datenbank nicht verfuegbar.");
      const slug = String(req.params.slug ?? "").slice(0, 120);
      const rows = await db.select().from(funnelCampaigns).where(eq(funnelCampaigns.slug, slug)).limit(1);
      const campaign = rows[0];
      if (!campaign || campaign.status !== "live") {
        res.status(404).setHeader("X-Robots-Tag", "noindex");
        res.type("html").send(
          "<!DOCTYPE html><html lang=\"de\"><head><meta charset=\"utf-8\"><title>Nicht gefunden</title></head><body style=\"font-family:sans-serif;text-align:center;padding-top:12vh;background:#080c16;color:#9aa6c2\"><h1 style=\"color:#e8ecf7\">Seite nicht gefunden</h1><p>Dieses Angebot ist aktuell nicht verfuegbar.</p></body></html>"
        );
        return;
      }
      if (!campaign.affiliateUrl) {
        res.status(404).setHeader("X-Robots-Tag", "noindex");
        res.type("html").send("<!-- Kampagne ohne Affiliate-Link: nicht auslieferbar -->");
        return;
      }
      const funnel = (campaign.landingJson ?? {}) as LandingFunnelPayload;
      const publicBase = (process.env.LANDING_PUBLIC_BASE ?? "").trim().replace(/\/+$/, "");
      const clickUrl = publicBase ? `${publicBase}/landings/${slug}/click` : "";
      const html = renderLandingHtml({
        campaignName: campaign.name,
        productTitle: campaign.name,
        affiliateUrl: campaign.affiliateUrl,
        ...(clickUrl ? { clickUrl } : {}),
        funnel,
      });
      // Block-4-Tracking: Views zaehlen (best effort, kein Ausfallgrund).
      db.update(funnelCampaigns).set({ viewCount: sql`${funnelCampaigns.viewCount} + 1` })
        .where(eq(funnelCampaigns.id, campaign.id)).catch(() => {});
      res.status(200).setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=120");
      res.type("html").send(html);
    } catch (error) {
      res.status(503).json({ ok: false, detail: "Landing-Datenbank nicht verfuegbar." });
    }
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, timestamp: Date.now() });
  });

  /**
   * Schema-Status ohne Zugangsdaten: nur Tabellennamen und der naechste Schritt.
   * Bewusst oeffentlich — Tabellennamen stehen im Repository, und ohne diesen
   * Endpunkt waere der Befund "Tabelle fehlt" nur mit Datenbank-Passwort zu
   * haben. Das ist der Unterschied zwischen Diagnose und Vermutung.
   */
  /**
   * Cron-Einstiegspunkt fuer den Outreach-Lauf.
   * Gesichert ueber METRICS_TOKEN; ohne gesetzten Token bleibt der Endpunkt zu.
   * Ohne OUTREACH_LIVE=1 laeuft der Aufruf als Trockenlauf und versendet nichts.
   */
  /**
   * Abmeldung aus dem Outreach. Bewusst ohne Login erreichbar: eine Huerde
   * vor der Abmeldung ist keine Einwilligung, sondern ein Rechtsverstoss.
   */
  app.get("/api/outreach/unsubscribe", async (req, res) => {
    const leadNodeKey = String(req.query.lead ?? "").trim();
    const email = String(req.query.email ?? "").trim();
    if (!leadNodeKey && !email.includes("@")) {
      res.status(400).send("Adresse oder Lead-Kennung fehlt.");
      return;
    }
    try {
      const result = leadNodeKey ? await optOutLeadNode(leadNodeKey) : await optOutEmail(email);
      res
        .status(200)
        .type("text/plain; charset=utf-8")
        .send(
          result.updated > 0
            ? "Abgemeldet. Es kommen keine weiteren Mails."
            : "Diese Adresse ist bereits abgemeldet oder nicht gespeichert. Es kommen keine weiteren Mails.",
        );
    } catch (error) {
      // Details bleiben im Server-Log: die Antwort soll keine Abfrage verraten.
      console.error("[outreach] Abmeldung fehlgeschlagen", error);
      res.status(500).send("Abmeldung konnte nicht gespeichert werden. Bitte kurz später erneut versuchen.");
    }
  });

  app.post("/api/cron/outreach", async (req, res) => {
    const token = process.env.METRICS_TOKEN?.trim();
    if (!token || req.header("authorization") !== `Bearer ${token}`) {
      res.status(401).json({ error: "Nicht autorisiert." });
      return;
    }
    try {
      const result = await runOutreachCycle({ limit: Number(req.query.limit ?? 10) });
      res.json({
        mode: result.status.mode,
        sent: result.sent,
        skipped: result.skipped,
        drafts: result.drafts.map((draft) => ({
          leadId: draft.leadId,
          band: draft.band,
          stepId: draft.stepId,
          status: draft.status,
          detail: draft.detail,
        })),
        reasons: result.status.reasons,
      });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  /**
   * Zustellbarkeit des Mailversands. Rein lesend: prueft die Absenderdomain
   * gegen die Domainliste des Anbieters, ohne Testmail.
   */
  app.get("/api/email-health", async (_req, res) => {
    const check = await checkEmailDomain();
    res.status(check.status === "unverified" ? 503 : 200).json({
      configured: check.configured,
      status: check.status,
      fromDomain: check.fromDomain,
      domainVerified: check.domainVerified,
      hint: check.hint,
    });
  });

  app.get("/api/schema-health", async (_req, res) => {
    const schema = await checkCoreTables();
    if (!schema) {
      res.status(503).json({ ok: null, reason: "Datenbank nicht erreichbar oder nicht konfiguriert." });
      return;
    }
    res.status(schema.ok ? 200 : 503).json({ ...readinessSchemaBlock(schema), summary: schema.summary });
  });
  app.get("/api/ready", async (_req, res) => {
    const database = await checkDatabaseHealth();
    const deployment = resolveDeploymentInfo();
    const influencerLearning = getInfluencerLearningLoopStatus();
    // Schema gehoert zur Bereitschaft: eine erreichbare Datenbank ohne die
    // Kerntabellen ist fuer den Funnel nicht bereit, auch wenn SELECT 1 geht.
    const schema = await checkCoreTables();
    const schemaBlock = schema ? readinessSchemaBlock(schema) : { ok: null, checked: 0, missing: [], hint: "Datenbank nicht pruefbar" };
    // Mailversand blockiert den Start nicht, muss aber sichtbar sein: eine
    // unverifizierte Absenderdomain heisst, dass Interessenten nichts bekommen.
    const emailCheck = await checkEmailDomain();
    const ready = database && (schema?.ok ?? true);
    res.status(ready ? 200 : 503).json({
      ok: ready,
      checks: {
        database,
        schema: schemaBlock,
        email: readinessEmailBlock(emailCheck),
        influencerLearningEnabled: influencerLearning.enabled,
        influencerLearningRunning: influencerLearning.running,
        influencerLearningLastCompletedAt: influencerLearning.lastCompletedAt,
        influencerLearningLastError: influencerLearning.lastError,
      },
      gitCommitSha: deployment.gitCommitSha,
      gitCommitShaReason: deployment.gitCommitShaReason,
      deployedAt: deployment.deployedAt,
      timestamp: Date.now(),
    });
  });

  // Ops-Debug (Sprint VM-Migration): Zeigt NUR Host/Port/DB (Passwort bleibt
  //_maskiert) und fuehrt einen echten Verbindungsauftrag mit kurzem Timeout
  // aus, damit die exakte Fehlerursache ohne Dashboard-Log-Zugang sichtbar wird.
  // Ops-Debug (Sprint VM-Migration): testet alle Host/SSL-Varianten fuer den
  // VM-Postgres ueber die nginx-SNI-443-Route in einem Durchlauf. NUR Host/
  // Port/DB + Erfolgsmeldung — Passwoerter bleiben garantiert maskiert.
  app.get("/api/db-debug", async (req, res) => {
    const token = process.env.METRICS_TOKEN?.trim();
    if (!token || req.header("authorization") !== `Bearer ${token}`) {
      res.status(401).json({ error: "Nicht autorisiert." });
      return;
    }
    const url = process.env.DATABASE_URL ?? "";
    let user = "";
    let database = "";
    let password = "";
    try {
      const u = new URL(url);
      user = u.username;
      database = u.pathname.replace(/^\//, "");
      password = u.password;
    } catch {
      // ungueltige URL — Varianten laufen mit leeren Credentials
    }
    const { Pool } = await import("pg");
    const variants: Array<{ name: string; config: Record<string, unknown> }> = [
      { name: "ip_no_verify", config: { host: "92.5.177.159", port: 443, user, database, password, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 6000, max: 1 } },
      { name: "ip_sni_www_no_verify", config: { host: "92.5.177.159", port: 443, user, database, password, ssl: { rejectUnauthorized: false, servername: "www.cybersarah-ki.com" }, connectionTimeoutMillis: 6000, max: 1 } },
      { name: "www_no_verify", config: { host: "www.cybersarah-ki.com", port: 443, user, database, password, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 6000, max: 1 } },
      { name: "www_sslmode_require_url", config: { connectionString: url, ssl: undefined, connectionTimeoutMillis: 6000, max: 1 } },
      { name: "ip_no_verify_disabled", config: { host: "92.5.177.159", port: 443, user, database, password, ssl: false, connectionTimeoutMillis: 6000, max: 1 } },
    ];
    const results: Array<Record<string, unknown>> = [];
    for (const variant of variants) {
      let pool: import("pg").Pool | null = null;
      const startedAt = Date.now();
      try {
        pool = new Pool(variant.config as never);
        const r = await pool.query("SELECT current_database() AS db, now() AS ts");
        results.push({ name: variant.name, ok: true, ms: Date.now() - startedAt, db: r.rows[0]?.db ?? null });
      } catch (error) {
        results.push({
          name: variant.name,
          ok: false,
          ms: Date.now() - startedAt,
          error: error instanceof Error ? error.message.slice(0, 220) : String(error).slice(0, 220),
        });
      } finally {
        try { await pool?.end(); } catch { /* Pool-Ende ist best effort */ }
      }
    }
    res.json({ ok: results.some((r) => r.ok === true), database, results });
  });

  app.get("/api/metrics", metricsHandler);

  // Sprint 346 — Autonome Draft-Engine: taeglicher Cron-Endpoint. Nutzt
  // bewusst METRICS_TOKEN als gemeinsames Ops-Token (bereits auf Render UND
  // als GitHub-Secret konfiguriert) — kein neues Secret noetig. Erzeugt
  // NUR pending-Entwuerfe; Freigabe bleibt dem Menschen vorbehalten.
  app.post("/api/cron/draft-engine", async (req, res) => {
    const configuredToken = process.env.METRICS_TOKEN?.trim();
    if (!configuredToken || req.header("authorization") !== `Bearer ${configuredToken}`) {
      res.status(401).json({ error: "Nicht autorisiert." });
      return;
    }
    try {
      const result = await runDraftEngine();
      console.info("[Draft-Engine] Lauf abgeschlossen:", JSON.stringify(result));
      res.json({ ok: true, result, timestamp: Date.now() });
    } catch (error) {
      console.error("[Draft-Engine] Lauf fehlgeschlagen:", error);
      res.status(500).json({ ok: false, error: error instanceof Error ? error.message : "unbekannter Fehler" });
    }
  });

  // Sprint 11 — Autonome Aufloesung ungeklaerter Veroeffentlichungen:
  // prueft (nur lesend) auf der Plattform, ob der Beitrag existiert, und
  // schliesst den Vorgang nachweisbar ab. Ohne Nachweis bleibt er beim
  // Menschen. Es wird nie gesendet und nie erneut gepostet.
  app.post("/api/cron/publishing-resolution", async (req, res) => {
    const configuredToken = process.env.METRICS_TOKEN?.trim();
    if (!configuredToken || req.header("authorization") !== `Bearer ${configuredToken}`) {
      res.status(401).json({ error: "Nicht autorisiert." });
      return;
    }
    try {
      const result = await resolveUncertainPublishing();
      console.info("[Publishing-Resolution] Lauf abgeschlossen:", JSON.stringify(result.summary));
      res.json({ ok: true, result, timestamp: Date.now() });
    } catch (error) {
      console.error("[Publishing-Resolution] Lauf fehlgeschlagen:", error);
      res.status(500).json({ ok: false, error: error instanceof Error ? error.message : "unbekannter Fehler" });
    }
  });

  // Revenue-Autopilot: bewertet reale Funnel-/Stripe-/Affiliate-Signale
  // und legt nur deduplizierte, messbare Experimente als pending Drafts ab.
  // Autonomer Revenue-Loop: ein Durchlauf (messen → priorisieren → handeln als
  // Entwurf → bewerten → festhalten). Externe Ansprache wird nie ausgelöst.
  app.post("/api/cron/revenue-loop", async (req, res) => {
    const configuredToken = process.env.METRICS_TOKEN?.trim();
    if (!configuredToken || req.header("authorization") !== `Bearer ${configuredToken}`) {
      res.status(401).json({ error: "Nicht autorisiert." });
      return;
    }
    try {
      const result = await runRevenueLoopIteration();
      console.info("[Revenue-Loop] Lauf abgeschlossen:", JSON.stringify({
        status: result.digest.status,
        lever: result.digest.lever?.key ?? null,
        actions: result.digest.actions.length,
        verdict: result.outcome?.verdict ?? null,
        persisted: result.persisted,
      }));
      res.status(result.persisted ? 200 : 207).json({
        ok: result.ok,
        persisted: result.persisted,
        summary: result.summary,
        lever: result.digest.lever,
        revenue: result.digest.revenue,
        reach: result.digest.reach,
        network: {
          total: result.digest.network.total,
          byStage: result.digest.network.byStage,
          staleCount: result.digest.network.staleCount,
          note: result.digest.network.note,
        },
        actions: result.digest.actions,
        directive: result.digest.directive,
        blockers: result.digest.blockers,
        verdict: result.outcome,
        timestamp: Date.now(),
      });
    } catch (error) {
      console.error("[Revenue-Loop] Lauf fehlgeschlagen:", error);
      res.status(500).json({ ok: false, error: error instanceof Error ? error.message : "unbekannter Fehler" });
    }
  });

  // Umsatz-, Reichweiten- und Netzwerk-Update (nur lesend, ohne Aktionen).
  app.get("/api/revenue-loop/status", async (req, res) => {
    const configuredToken = process.env.METRICS_TOKEN?.trim();
    if (!configuredToken || req.header("authorization") !== `Bearer ${configuredToken}`) {
      res.status(401).json({ error: "Nicht autorisiert." });
      return;
    }
    try {
      const digest = (await runRevenueLoopIteration({ persist: false })).digest;
      const history = await revenueLoopHistory(10);
      res.json({ ok: true, digest, history, timestamp: Date.now() });
    } catch (error) {
      res.status(500).json({ ok: false, error: error instanceof Error ? error.message : "unbekannter Fehler" });
    }
  });

  app.post("/api/cron/revenue-autopilot", async (req, res) => {
    const configuredToken = process.env.METRICS_TOKEN?.trim();
    if (!configuredToken || req.header("authorization") !== `Bearer ${configuredToken}`) {
      res.status(401).json({ error: "Nicht autorisiert." });
      return;
    }
    try {
      const result = await runRevenueAutopilot(3);
      console.info("[Revenue-Autopilot] Lauf abgeschlossen:", JSON.stringify({
        status: result.status,
        generated: result.generated,
        skipped: result.skipped,
      }));
      res.json({ ok: true, result, timestamp: Date.now() });
    } catch (error) {
      console.error("[Revenue-Autopilot] Lauf fehlgeschlagen:", error);
      res.status(500).json({ ok: false, error: error instanceof Error ? error.message : "unbekannter Fehler" });
    }
  });


  // Zentraler Autopilot: echte Revenue-Scans + datenbasierte Optimierung +
  // Creator-/Ideen-Entwuerfe in einem idempotenten, authentifizierten Lauf.
  app.post("/api/cron/control-center-autopilot", async (req, res) => {
    const configuredToken = process.env.METRICS_TOKEN?.trim();
    if (!configuredToken || req.header("authorization") !== `Bearer ${configuredToken}`) {
      res.status(401).json({ error: "Nicht autorisiert." });
      return;
    }
    try {
      const result = await runControlCenterAutopilot();
      console.info("[Control-Center-Autopilot] Lauf abgeschlossen:", JSON.stringify({
        ok: result.ok,
        realActions: result.realActions.map(redactAutopilotLog),
        blocked: result.blocked.map(redactAutopilotLog),
      }));
      res.status(result.ok ? 200 : 207).json({ ok: result.ok, result, timestamp: Date.now() });
    } catch (error) {
      console.error("[Control-Center-Autopilot] Lauf fehlgeschlagen:", redactAutopilotLog(error));
      res.status(500).json({ ok: false, error: "Autopilot-Lauf fehlgeschlagen. Administrator-Log pruefen." });
    }
  });

  // Sprint 66 — Live-Runtime-Endpunkte fuer das Preview-Panel (auth-pflichtig).
  installRuntimeLogger();
  attachAnomalyDetector();
  const requireRuntimeUser = async (
    req: express.Request,
    res: express.Response,
  ): Promise<boolean> => {
    try {
      await sdk.authenticateRequest(req);
      return true;
    } catch {
      res.status(401).json({ error: "Authentifizierung erforderlich." });
      return false;
    }
  };

  /**
   * Produkt-Autopilot: legt faellige Produkte autonom bei Digistore24 an.
   * Auth wie bei den anderen Cron-Routen (Bearer METRICS_TOKEN).
   */
  /**
   * IPN-Eingang nachweisen: letzte Digistore24-Ereignisse, ohne Kaeuferdaten.
   * Damit ist ein echtes Testereignis von Digistore24 in Sekunden pruefbar,
   * statt es aus dem Dashboard zu erraten.
   */
  app.get("/api/digistore24/ipn-status", async (req, res) => {
    const configuredToken = process.env.METRICS_TOKEN?.trim();
    if (!configuredToken || req.header("authorization") !== `Bearer ${configuredToken}`) {
      res.status(401).json({ error: "Nicht autorisiert." });
      return;
    }
    const db = await getDb();
    if (!db) {
      res.status(503).json({ ok: false, detail: "Datenbank nicht verfuegbar." });
      return;
    }
    const rows = await db
      .select({
        orderKey: conversionEvents.orderKey,
        eventType: conversionEvents.eventType,
        amountCents: conversionEvents.amountCents,
        commissionCents: conversionEvents.commissionCents,
        currency: conversionEvents.currency,
        productSlug: conversionEvents.productSlug,
        occurredAt: conversionEvents.occurredAt,
        id: conversionEvents.id,
      })
      .from(conversionEvents)
      .orderBy(desc(conversionEvents.id))
      .limit(5);
    const secretsConfigured = (process.env.DIGISTORE24_IPN_SECRET ?? process.env.DIGISTORE24_PASSPHRASE ?? "")
      .split(",").map((entry) => entry.trim()).filter(Boolean).length;
    res.json({
      ok: true,
      secretsConfigured,
      events: rows.map((row) => ({
        orderKey: row.orderKey,
        eventType: row.eventType,
        amountCents: row.amountCents,
        commissionCents: row.commissionCents,
        currency: row.currency,
        productSlug: row.productSlug,
        occurredAt: row.occurredAt,
        receivedAt: row.occurredAt,
      })),
      detail: rows.length
        ? "IPN-Ereignisse vorhanden."
        : "Noch kein IPN verbucht — Digistore24 hat entweder nichts gesendet oder die IPN-URL ist im Konto nicht gesetzt.",
    });
  });

  /** X-Token: Diagnose und erzwungener Refresh (Bearer METRICS_TOKEN). */
  app.get("/api/x-token/status", async (req, res) => {
    const configuredToken = process.env.METRICS_TOKEN?.trim();
    if (!configuredToken || req.header("authorization") !== `Bearer ${configuredToken}`) {
      res.status(401).json({ error: "Nicht autorisiert." });
      return;
    }
    try {
      res.json(await xTokenDiagnostics());
    } catch (error) {
      res.status(500).json({ ok: false, detail: error instanceof Error ? error.message : "Diagnose fehlgeschlagen." });
    }
  });

  app.post("/api/cron/x-token/refresh", async (req, res) => {
    const configuredToken = process.env.METRICS_TOKEN?.trim();
    if (!configuredToken || req.header("authorization") !== `Bearer ${configuredToken}`) {
      res.status(401).json({ error: "Nicht autorisiert." });
      return;
    }
    try {
      const resolved = await resolveXToken({ force: true });
      res.status(resolved.token ? 200 : 503).json({
        ok: Boolean(resolved.token),
        refreshed: resolved.refreshed,
        detail: resolved.reason ?? (resolved.refreshed ? "Token erneuert." : "Token unveraendert."),
      });
    } catch (error) {
      res.status(500).json({ ok: false, detail: error instanceof Error ? error.message : "Refresh fehlgeschlagen." });
    }
  });

  /** Fehlgeschlagene Publikations-Jobs kontrolliert erneut einplanen. */
  app.post("/api/cron/publishing-retry", async (req, res) => {
    const configuredToken = process.env.METRICS_TOKEN?.trim();
    if (!configuredToken || req.header("authorization") !== `Bearer ${configuredToken}`) {
      res.status(401).json({ error: "Nicht autorisiert." });
      return;
    }
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const limit = Number(body.limit ?? 25);
    try {
      const result = await retryFailedJobsControlled({
        limit: Number.isFinite(limit) ? limit : 25,
        dryRun: body.dryRun === true,
      });
      console.info("[Publishing-Retry]", JSON.stringify({ requeued: result.requeued, skipped: result.skipped.length }));
      res.status(result.ok ? 200 : 503).json(result);
    } catch (error) {
      res.status(500).json({ ok: false, detail: error instanceof Error ? error.message : "Wiederaufnahme fehlgeschlagen." });
    }
  });

  app.post("/api/cron/product-autopilot", async (req, res) => {
    const configuredToken = process.env.METRICS_TOKEN?.trim();
    if (!configuredToken || req.header("authorization") !== `Bearer ${configuredToken}`) {
      res.status(401).json({ error: "Nicht autorisiert." });
      return;
    }
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const maxProducts = Number(body.maxProducts ?? 1);
    try {
      const result = await runProductAutopilot({
        maxProducts: Number.isFinite(maxProducts) ? maxProducts : 1,
        dryRun: body.dryRun === true,
        force: body.force === true,
      });
      console.info("[Produkt-Autopilot] Lauf:", JSON.stringify({
        mode: result.mode, created: result.created.length, failed: result.failed.length, detail: result.detail ?? null,
      }));
      res.status(result.ok ? 200 : 503).json(result);
    } catch (error) {
      res.status(500).json({ ok: false, detail: error instanceof Error ? error.message : "Autopilot-Fehler." });
    }
  });

  app.get("/api/product-autopilot/status", async (req, res) => {
    const configuredToken = process.env.METRICS_TOKEN?.trim();
    if (!configuredToken || req.header("authorization") !== `Bearer ${configuredToken}`) {
      res.status(401).json({ error: "Nicht autorisiert." });
      return;
    }
    try {
      res.json(await productAutopilotStatus());
    } catch (error) {
      res.status(500).json({ ok: false, detail: error instanceof Error ? error.message : "Status nicht lesbar." });
    }
  });

  app.get("/api/runtime/status", async (req, res) => {
    if (!(await requireRuntimeUser(req, res))) return;
    const logs = getRuntimeLogs();
    res.json(
      buildRuntimeStatusSnapshot({
        input: {
          processUp: true,
          lastErrorAtMs: logs.filter((entry) => entry.level === "error").at(-1)?.atMs,
          nowMs: Date.now(),
        },
        activeUrl: process.env.PUBLIC_APP_URL || `http://localhost:${process.env.PORT || "3000"}`,
        port: parseInt(process.env.PORT || "3000", 10),
        connectionKind: "sse",
        pingMs: null,
        buffer: logs,
        serverUptimeMs: Date.now() - startedAt,
      }),
    );
  });

  app.get("/api/runtime/logs", async (req, res) => {
    if (!(await requireRuntimeUser(req, res))) return;
    const limit = Math.min(500, Math.max(1, parseInt(String(req.query.limit), 10) || 100));
    const levelsParam = String(req.query.levels || "");
    const levels = levelsParam
      .split(",")
      .map((level) => level.trim())
      .filter((level): level is "info" | "warn" | "error" | "success" =>
        ["info", "warn", "error", "success"].includes(level),
      );
    const filtered = filterRuntimeLogs(getRuntimeLogs(), {
      levels: levels.length > 0 ? levels : undefined,
      query: typeof req.query.query === "string" ? req.query.query : undefined,
    });
    res.json({ entries: filtered.slice(-limit).reverse(), total: filtered.length });
  });

  // Sprint 353 — Agentic-Loop-Telemetrie: SSE-Stream pro Session-ID.
  // Reconnect-Sicherheit: Last-Event-ID wird nachgeliefert (atomares
  // subscribeWithReplay), danach folgt der Live-Stream; Heartbeat haelt
  // Proxies waerme, close raeumt Abonnenten und Timer ab.
  app.get("/api/agentic-loops/:sessionId/stream", async (req, res) => {
    const sessionId = String(req.params.sessionId ?? "");
    if (!isValidLoopSessionId(sessionId)) {
      res.status(400).json({ error: "Ungueltige Session-ID (4-64 Zeichen, [A-Za-z0-9_-])." });
      return;
    }
    if (!(await requireRuntimeUser(req, res))) return;
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write(": loop-telemetrie verbunden\n\n");
    const sinceHeader = req.headers["last-event-id"];
    const sinceEventId = Number.isFinite(Number(sinceHeader)) ? Number(sinceHeader) : 0;
    const { unsubscribe } = agenticLoopTelemetryBus.subscribeWithReplay(sessionId, (event) => {
      res.write(`id: ${event.id}\nevent: ${event.event}\ndata: ${JSON.stringify(event)}\n\n`);
    }, sinceEventId);
    const heartbeat = setInterval(() => {
      res.write(`: ping ${Date.now()}\n\n`);
    }, 15_000);
    req.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  app.get("/api/runtime/logs/stream", async (req, res) => {
    if (!(await requireRuntimeUser(req, res))) return;
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write(": stream verbunden\n\n");
    for (const entry of getRuntimeLogs().slice(-100)) {
      res.write(`data: ${JSON.stringify(entry)}\n\n`);
    }
    const unsubscribe = subscribeRuntimeLogs((entry) => {
      res.write(`data: ${JSON.stringify(entry)}\n\n`);
    });
    const heartbeat = setInterval(() => {
      res.write(`: ping ${Date.now()}\n\n`);
    }, 15_000);
    req.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    }),
  );

  // Statischer Expo-Web-Export (Render-Einzel-Dienst): Dateien aus
  // web-dist ausliefern, unbekannte GET-Pfade auf index.html fallen.
  const webDistDir = resolveWebDistDir(process.cwd());
  if (webDistDir) {
    // Catch-all NACH allen /api-Routen: Datei aus dem Web-Export liefern,
    // sonst index.html (Static-Site-Export, client-seitiges Routing).
    app.get("/{*splat}", (req, res) => {
      if (!isWebFallbackCandidate(req.method, req.path)) {
        res.status(404).json({ error: "Not found" });
        return;
      }
      const relative = mapUrlPathToWebFile(req.path);
      const filePath = relative ? path.join(webDistDir, relative) : null;
      if (filePath && existsSync(filePath)) {
        res.sendFile(filePath);
        return;
      }
      // Fallback nur fuer pfadaehnliche Requests (keine Asset-Endungen).
      const looksLikeAsset = /\.[a-zA-Z0-9]+$/.test(req.path.split("?")[0]);
      const indexPath = path.join(webDistDir, "index.html");
      if (!looksLikeAsset && existsSync(indexPath)) {
        res.sendFile(indexPath);
        return;
      }
      res.status(404).json({ error: "Not found" });
    });
    console.log(`[api] serving static web export from ${webDistDir}`);
  }

  // Sprint 69: Globale JSON-Fehlerbehandlung — NIE HTML-Fehlerseiten an
  // API-Clients ausliefern (Express-Default 404/500 liefert sonst HTML und
  // loest client-seitige JSON-Parse-Exceptions aus).
  app.use((req, res) => {
    res.status(404).json({ error: "Not found", path: req.path, method: req.method });
  });
   
  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    console.error("[api] unhandled error:", req.method, req.path, error);
    const status = typeof (error as { status?: number })?.status === "number" ? (error as { status: number }).status : 500;
    if (!res.headersSent) {
      res.status(status).json({ error: "Internal server error", path: req.path, method: req.method });
    }
  });

  const port = parseInt(process.env.PORT || "3000", 10);
  void restoreRouterState().catch(() => undefined);
  void initProviderAdmin().catch(() => undefined);
  // Sprint 196 + Sprint 2/10 — Autonomer Route-Rotations-Agent:
  // Zustand UND erster Health-Tick werden vor dem Listener abgeschlossen.
  // So kann kein erster produktiver Request eine persistierte, inzwischen
  // degradierte Primärroute überholen. restoreRouteRotationState behandelt
  // DB-/Probe-Probleme intern best-effort; der Server bleibt startfähig.
  await restoreRouteRotationState();

  // Sprint 169 — Port-Konflikt-Haertung (EADDRINUSE): Ohne diesen Handler
  // wirft der Listener eine unbehandelte Exception mit rohem Stack-Trace und
  // der Supervisor (PM2/Render) startet blind gegen denselben belegten Port
  // in einen Restart-Loop. Jetzt: loesbare, deutsche Fehlermeldung ueber den
  // Runtime-Logger (speist auch die port_in_use-Signatur des Self-Healing-
  // Ledgers) und kontrollierter Exit — das Recovery entscheidet der Supervisor.
  server.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") {
      console.error(
        `[api] FEHLER EADDRINUSE: Port ${port} ist bereits belegt. Belegenden Prozess finden (lsof -i :${port} bzw. Render-Log) oder PORT auf freien Wert setzen. Prozess wird kontrolliert beendet.`,
      );
    } else {
      console.error("[api] Listener-Fehler, Prozess wird beendet:", error);
    }
    process.exit(1);
  });

  server.listen(port, () => {
    console.log(`[api] server listening on port ${port}`);
    startOptimizerLoop();
    startPublishingAutopilot();
    startChannelAutopilot();
    startInfluencerLearningLoop();
    if (process.env.DIGISTORE24_API_KEY?.trim()) {
      const pullOnce = async (reason: string) => {
        const r = await syncDigistore24Commissions(30);
        if (r.ok) {
          console.log(`[d24-sync] ${reason}: ${r.inserted} neu, ${r.duplicates} dupliziert (${r.paymentsFetched} Zahlungen, ${r.refundsFetched} Rueckerstattungen)`);
        } else {
          console.error(`[d24-sync] ${reason} fehlgeschlagen: ${r.detail ?? "unbekannt"}`);
        }
      };
      setTimeout(() => void pullOnce("initial"), 45_000);
      setInterval(() => void pullOnce("alle 6h"), 6 * 60 * 60 * 1000);
    }
  });
}

// Sprint 169 — Globale Async-Exception-Haertung: Unbehandelte Rejections
// beenden Node seit v15 sofort mit rohem Stack. Sie landen jetzt sauber im
// Runtime-Logger und damit im Self-Healing-Ledger (Signatur
// unhandled_rejection) — der Prozess bleibt am Leben, der Fehler bleibt
// beobachtbar und klassifiziert. Unbehandelte Exceptions sind dagegen nicht
// fortsetzbar (Interna unklar): loggen und kontrolliert beenden (Exit 1),
// damit PM2/Render sauber statt mitten im Request neu starten.
process.on("unhandledRejection", (reason) => {
  console.error("[api] Unbehandelte Promise-Rejection:", reason);
});

process.on("uncaughtException", (error) => {
  console.error(
    "[api] Unbehandelte Exception — Prozess wird kontrolliert beendet:",
    error,
  );
  process.exit(1);
});

startServer().catch((error) => {
  console.error("[api] Server-Start fehlgeschlagen:", error);
  process.exit(1);
});
