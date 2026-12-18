import { queueRevenueIncidents } from "./revenue-incident-queue";
import { runDraftEngine, type DraftEngineRunResult } from "./draft-engine";
import { runRevenueAutopilot, type RevenueAutopilotRunResult } from "./revenue-autopilot";
import { triggerRevenueScan } from "./revenue-command-service";
import { deriveUltraAutopilotDecision, type UltraAutopilotDecision } from "../lib/ultra-orchestrator-logic";
import { b2bNetworkOverview, refreshInfluencerLearning } from "./growth-network-service";
import { runGrowthPulse } from "./always-on-growth";
import { assertControlCenterAutopilotEnabled } from "../lib/control-center-operator-policy";
import { revenueThroughputOverview } from "./revenue-throughput-service";
import { runAiInfluenzaAutopilotStep, type AiInfluenzaAutopilotResult } from "./ai-influenza-autopilot";
import { runSalesCatalogStep, type SalesCatalogRunResult } from "./ai-influenza-sales-catalog";
import { runHubDraftAutopilot, type HubDraftRunResult } from "./hub-draft-autopilot";
import { runRevenueDiscovery, type DiscoveryRunResult } from "./revenue-discovery-service";

export type ControlCenterAutopilotResult = {
  ok: boolean;
  startedAt: string;
  finishedAt: string;
  scans: {
    hara: { ok: boolean; detail: string };
    expansion: { ok: boolean; detail: string };
  };
  drafts: DraftEngineRunResult;
  revenue: RevenueAutopilotRunResult;
  growth: {
    influencerPersonasLearned: number;
    influencerExperimentsQueued: number;
    b2bNodes: number;
    b2bQualified: number;
    b2bPartners: number;
    b2bPersonaAssignments: number;
    b2bExpansionQueue: number;
    saasLoopFocus: string;
    saasLoopOwnerPersona: string;
  };
  growthPulse: Awaited<ReturnType<typeof runGrowthPulse>> | null;
  throughput: Awaited<ReturnType<typeof revenueThroughputOverview>> | null;
  /** AI Influenza Team: autonom weitergeschaltete Auftragsschritte des Tageslaufs. */
  aiInfluenza: AiInfluenzaAutopilotResult | null;
  /** AI Influenza Team: Kataloglage auf Stripe und Digistore24. */
  salesCatalog: SalesCatalogRunResult | null;
  /** Hub-Abdeckung: alle vier Loop-Stufen je Geschaeftsbereich bespielt. */
  hubDrafts: HubDraftRunResult | null;
  /** Umsatz-Discovery: neue oder integrierbare Umsatzwege als Ideen-Entwurf. */
  revenueDiscovery: DiscoveryRunResult | null;
  realActions: string[];
  deferred: string[];
  blocked: string[];
  /** Agentforge2/AGI-Agenten adoption: next safe control-loop action. */
  decision: UltraAutopilotDecision;
};

export type ControlCenterAutopilotDeps = {
  scan?: typeof triggerRevenueScan;
  revenue?: typeof runRevenueAutopilot;
  drafts?: typeof runDraftEngine;
  learnInfluencers?: typeof refreshInfluencerLearning;
  b2bOverview?: typeof b2bNetworkOverview;
  growth?: typeof runGrowthPulse;
  incidentQueue?: typeof queueRevenueIncidents;
  throughput?: typeof revenueThroughputOverview;
  aiInfluenza?: typeof runAiInfluenzaAutopilotStep;
  salesCatalog?: typeof runSalesCatalogStep;
  hubDrafts?: typeof runHubDraftAutopilot;
  discovery?: typeof runRevenueDiscovery;
};

async function scan(path: "hara/scan" | "expansion/scan", trigger: typeof triggerRevenueScan): Promise<{
  ok: boolean;
  detail: string;
  /**
   * "infrastructure" = Relay/Engine nicht erreichbar oder nicht konfiguriert.
   * Das ist kein Datenfehler: die internen Revenue-Signale laufen trotzdem,
   * deshalb darf ein solcher Ausfall den Lauf nicht als Blockade beenden.
   */
  failureKind: "none" | "infrastructure" | "unknown";
}> {
  try {
    const result = await trigger(path);
    return {
      ok: result.accepted === true,
      detail: result.background ? "vom echten Revenue-Worker angenommen" : result.completed ? "vom echten Revenue-Worker abgeschlossen" : "angenommen",
      failureKind: "none",
    };
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    const infrastructure = code === "PRECONDITION_FAILED" || code === "SERVICE_UNAVAILABLE";
    return {
      ok: false,
      detail: error instanceof Error ? error.message : "Scan fehlgeschlagen",
      failureKind: infrastructure ? "infrastructure" : "unknown",
    };
  }
}

/**
 * Ein echter Control-Center-Autopilot-Lauf.
 * Keine Mock-/Sandbox-Ergebnisse: HARA/Expansion treffen den konfigurierten
 * Revenue-Worker, Revenue-Optimierung nutzt Live-Signale und die Draft-Engine
 * nutzt nur echte konfigurierte LLM-Routen. Externe Veröffentlichungen und
 * Preis-/Geldaktionen bleiben bewusst außerhalb dieses reversiblen Loops.
 */
export async function runControlCenterAutopilot(deps: ControlCenterAutopilotDeps = {}): Promise<ControlCenterAutopilotResult> {
  assertControlCenterAutopilotEnabled(process.env);
  const startedAt = new Date().toISOString();
  const trigger = deps.scan ?? triggerRevenueScan;
  const runRevenue = deps.revenue ?? runRevenueAutopilot;
  const runDrafts = deps.drafts ?? runDraftEngine;
  const learnInfluencers = deps.learnInfluencers ?? refreshInfluencerLearning;
  const getB2BOverview = deps.b2bOverview ?? b2bNetworkOverview;
  const growthRunner = deps.growth ?? runGrowthPulse;
  const throughputRunner = deps.throughput ?? revenueThroughputOverview;
  const influenzaRunner = deps.aiInfluenza ?? runAiInfluenzaAutopilotStep;
  const catalogRunner = deps.salesCatalog ?? runSalesCatalogStep;
  const hubDraftRunner = deps.hubDrafts ?? runHubDraftAutopilot;
  const discoveryRunner = deps.discovery ?? runRevenueDiscovery;

  const [hara, expansion] = await Promise.all([scan("hara/scan", trigger), scan("expansion/scan", trigger)]);
  const revenue = await runRevenue(5);
  const drafts = await runDrafts();
  let hubDrafts: HubDraftRunResult | null = null;
  let hubDraftError: string | null = null;
  try { hubDrafts = await hubDraftRunner(); }
  catch (error) { hubDraftError = error instanceof Error ? error.message : "Hub-Entwuerfe fehlgeschlagen"; }
  let discovery: DiscoveryRunResult | null = null;
  let discoveryError: string | null = null;
  try { discovery = await discoveryRunner(); }
  catch (error) { discoveryError = error instanceof Error ? error.message : "Umsatz-Discovery fehlgeschlagen"; }
  const [learning, b2b] = await Promise.all([learnInfluencers(), getB2BOverview()]);
  const growth = {
    influencerPersonasLearned: learning.evolutions.length,
    influencerExperimentsQueued: learning.plan.queue.length,
    b2bNodes: b2b.counts.nodes,
    b2bQualified: b2b.counts.qualified,
    b2bPartners: b2b.counts.partners,
    b2bPersonaAssignments: b2b.personaAssignments?.length ?? 0,
    b2bExpansionQueue: b2b.expansionQueue?.length ?? 0,
    saasLoopFocus: b2b.saasLoop?.focus ?? "unavailable",
    saasLoopOwnerPersona: b2b.saasLoop?.ownerPersona ?? "unassigned",
  };

  const realActions: string[] = [];
  let growthPulse: Awaited<ReturnType<typeof runGrowthPulse>> | null = null;
  let throughput: Awaited<ReturnType<typeof revenueThroughputOverview>> | null = null;
  let growthError: string | null = null;
  let throughputError: string | null = null;
  let aiInfluenza: AiInfluenzaAutopilotResult | null = null;
  let aiInfluenzaError: string | null = null;
  let salesCatalog: SalesCatalogRunResult | null = null;
  let salesCatalogError: string | null = null;
  try { growthPulse = await growthRunner(); }
  catch (error) { growthError = error instanceof Error ? error.message : "Growth Pulse fehlgeschlagen"; }
  try { throughput = await throughputRunner(); }
  catch (error) { throughputError = error instanceof Error ? error.message : "Revenue Throughput Supervisor fehlgeschlagen"; }
  try { aiInfluenza = await influenzaRunner(); }
  catch (error) { aiInfluenzaError = error instanceof Error ? error.message : "AI-Influenza-Autopilot fehlgeschlagen"; }
  try { salesCatalog = await catalogRunner(); }
  catch (error) { salesCatalogError = error instanceof Error ? error.message : "Katalog-Schritt fehlgeschlagen"; }
  const deferred: string[] = [];
  const blocked: string[] = [];
  for (const [label, result] of [["HARA", hara], ["Expansion", expansion]] as const) {
    if (result.ok) { realActions.push(`${label}-Live-Scan gestartet`); continue; }
    if (result.failureKind === "infrastructure") {
      // Die externen Scans sind Zusatzsignale; der interne Revenue-Pfad
      // (runRevenueAutopilot) laeuft im selben Lauf weiter. Ein toter Relay
      // wird deshalb als offener Punkt gemeldet statt den ganzen Lauf zu
      // blockieren — verschwinden darf er aber nicht.
      deferred.push(`${label}-Live-Scan ausgesetzt: ${result.detail} (interne Revenue-Signale laufen weiter)`);
      continue;
    }
    blocked.push(`${label}: ${result.detail}`);
  }
  if ((drafts.generated.content ?? 0) > 0) realActions.push(`${drafts.generated.content} Creator-Content-Entwürfe erzeugt`);
  if ((drafts.generated.idea ?? 0) > 0) realActions.push(`${drafts.generated.idea} Produktideen erzeugt`);
  if ((drafts.generated["revenue-loop"] ?? 0) > 0) realActions.push(`${drafts.generated["revenue-loop"]} Revenue-Loop-Entwürfe erzeugt`);
  if (revenue.internallyApproved) realActions.push(`${revenue.internallyApproved} interne Revenue-Experimente automatisch geprüft und freigegeben (kein Versand, keine Buchung).`);
  if (revenue.generated > 0) realActions.push(`${revenue.generated} datenbasierte Revenue-Experimente erzeugt`);
  if (growth.influencerPersonasLearned > 0) realActions.push(`${growth.influencerPersonasLearned} Influencer-Personas aus Live-Signalen weiterentwickelt`);
  if (growth.influencerExperimentsQueued > 0) realActions.push(`${growth.influencerExperimentsQueued} Influencer-Lernexperimente priorisiert`);
  if (growth.b2bQualified > 0) realActions.push(`${growth.b2bQualified} qualifizierte B2B-Beziehungen im Netzwerk bewertet`);
  if (growth.b2bPersonaAssignments > 0) realActions.push(`${growth.b2bPersonaAssignments} B2B-Beziehungen autonom passenden KI-Personas zugeordnet`);
  if (growth.b2bExpansionQueue > 0) realActions.push(`${growth.b2bExpansionQueue} B2B-Expansion-/Nurture-Aktionen priorisiert`);
  realActions.push(`SaaS Loop Engineering: Fokus ${growth.saasLoopFocus}, Owner-Persona ${growth.saasLoopOwnerPersona}`);
  if (hubDraftError) blocked.push(`Hub-Entwuerfe: ${hubDraftError}`);
  if (hubDrafts) {
    if (hubDrafts.created > 0) realActions.push(`${hubDrafts.created} Hub-Entwuerfe erzeugt (${hubDrafts.coverage.coveragePct}% Loop-Abdeckung)`);
    if (hubDrafts.loopDrafts.created > 0) realActions.push(`${hubDrafts.loopDrafts.created} Loop-Engineering-Entwurf/Entwuerfe je Bereich erzeugt`);
    if (hubDrafts.skipped.length > 0) deferred.push(`Hub-Entwuerfe: ${hubDrafts.skipped.length} uebersprungen (${hubDrafts.skipped.slice(0, 2).map(item => `${item.hub}/${item.stage}: ${item.reason}`).join(" · ")})`);
    if (hubDrafts.coverage.emptyHubs.length > 0) deferred.push(`Hub-Entwuerfe: noch ohne jede Stufe: ${hubDrafts.coverage.emptyHubs.join(", ")}`);
  }
  if (discoveryError) blocked.push(`Umsatz-Discovery: ${discoveryError}`);
  if (discovery) {
    if (discovery.created > 0) realActions.push(`${discovery.created} Umsatz-Kandidat(en) als Entwurf zur Freigabe vorgelegt (${discovery.integrate} integrierbar, ${discovery.test} zu testen)`);
    if (discovery.created === 0 && discovery.evaluated > 0) deferred.push(`Umsatz-Discovery: ${discovery.evaluated} Kandidat(en) bewertet, keiner neu (bereits vorgelegt oder zu schwach)`);
    if (discovery.integrate > 0) realActions.push(`Umsatz-Discovery: ${discovery.integrate} Kandidat(en) mit vollstaendigem Beleg integrierbar`);
  }
  if (growthPulse?.generated) realActions.push(`${growthPulse.generated} datenbasierte Reichweiten-/Funnel-Entwuerfe erzeugt`);
  if (growthError) blocked.push(`Growth Pulse: ${growthError}`);
  if (throughputError) blocked.push(`Revenue Throughput: ${throughputError}`);
  if (aiInfluenzaError) blocked.push(`AI Influenza: ${aiInfluenzaError}`);
  if (aiInfluenza) {
    if (aiInfluenza.advanced > 0) realActions.push(`${aiInfluenza.advanced} AI-Influenza-Auftragsschritte autonom weitergeschaltet`);
    if (aiInfluenza.waiting > 0) deferred.push(`AI Influenza: ${aiInfluenza.waiting} Schritt(e) warten auf Freigabe`);
    if (aiInfluenza.failed > 0) blocked.push(`AI Influenza: ${aiInfluenza.failed} Schritt(e) fehlgeschlagen${aiInfluenza.error ? ` (${aiInfluenza.error})` : ""}`);
  }
  if (salesCatalogError) blocked.push(`AI Influenza Katalog: ${salesCatalogError}`);
  if (salesCatalog) {
    if (salesCatalog.executed > 0) realActions.push(`${salesCatalog.executed} Stripe-Katalogpreis(e) autonom angelegt`);
    if (salesCatalog.reused.length > 0)
      deferred.push(
        `AI Influenza Katalog: ${salesCatalog.reused.length} vorhandene(r) Stripe-Preis(e) wiederverwendet, IDs als STRIPE_AI_INFLUENZA_PRICE_ID_* übernehmen`,
      );
    if (salesCatalog.dryRun && salesCatalog.plans > 0) deferred.push(`AI Influenza Katalog: Trockenlauf über ${salesCatalog.plans} Pläne`);
    if (salesCatalog.needsReview > 0)
      deferred.push(
        `AI Influenza Katalog: ${salesCatalog.needsReview} ${salesCatalog.needsReview === 1 ? "Zahlungsplan-Entwurf wartet" : "Zahlungsplan-Entwürfe warten"} auf Freigabe`,
      );
    if (salesCatalog.error) {
      blocked.push(`AI Influenza Katalog: ${salesCatalog.error}`);
    } else if (salesCatalog.blocked.length > 0) {
      // Fehlende Schluessel oder Seiten sind Konfiguration, kein Defekt: sie
      // warten, statt den ganzen Tageslauf rot zu faerben.
      const preview = salesCatalog.blocked.slice(0, 2).join(" · ");
      const count = salesCatalog.blocked.length;
      deferred.push(`AI Influenza Katalog: ${count} ${count === 1 ? "offener Punkt" : "offene Punkte"} (${preview})`);
    }
  }
  if (throughput) {
    if (throughput.status === "repair") blocked.push(...throughput.blockers.map(item => `Revenue: ${item}`));
    else realActions.push(`Revenue Throughput stabil · 30d Run-Rate ${throughput.revenueVelocity.monthlyRunRateEur.toLocaleString("de-DE")} EUR`);
    for (const gap of throughput.configurationGaps ?? []) deferred.push(`Revenue: ${gap}`);
  }
  if (throughput?.incidents?.length) {
    try {
      const queue = await (deps.incidentQueue ?? queueRevenueIncidents)(throughput.incidents);
      if (queue.queued) realActions.push(`${queue.queued} Revenue-Incidents persistent priorisiert`);
    } catch { blocked.push("Revenue Incident Queue: Speicherung fehlgeschlagen"); }
  }
  for (const item of drafts.skipped) {
    const detail = `${item.kind}: ${item.reason}`;
    // Ein erschoepftes Zeitbudget ist kein Defekt: die Draft-Engine bricht
    // bewusst ab und setzt im naechsten Cron-Lauf fort (truncated = true).
    // Frueher landete das als "echte Blockade" im Bericht und faerbte den
    // Autopilot-Lauf dauerhaft rot, obwohl in jedem Lauf Entwuerfe entstanden.
    const budgetPause = drafts.truncated === true && /Zeitbudget/i.test(item.reason);
    if (budgetPause || /\b429\b|quota|rate.?limit|resource_exhausted|too many requests|temporarily deferred|circuit breaker/i.test(item.reason)) deferred.push(detail);
    else blocked.push(detail);
  }

  return {
    ok: hara.ok && expansion.ok && blocked.length === 0 && deferred.length === 0,
    startedAt,
    finishedAt: new Date().toISOString(),
    scans: { hara, expansion },
    drafts,
    revenue,
    growth,
    growthPulse,
    throughput,
    aiInfluenza,
    salesCatalog,
    hubDrafts,
    revenueDiscovery: discovery,
    realActions,
    deferred,
    blocked,
    decision: deriveUltraAutopilotDecision({ blocked, deferred, realActions }),
  };
}
