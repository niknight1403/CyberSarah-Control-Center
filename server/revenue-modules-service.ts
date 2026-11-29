/**
 * Revenue-Fachmodule — Service (OS v5). Fail-closed: ein fehlendes Modul
 * reisst die Overview nicht; fehlende Daten sind null/not-configured.
 * Keine externen Schreibzugriffe, keine Secrets, keine erfundenen Zahlen.
 */
import { TRPCError } from "@trpc/server";
import { desc, eq } from "drizzle-orm";

import { decisions, revenueMetrics } from "../drizzle/schema";
import {
  buildFunnelPlan, detectRevenueAnomaly, evaluateMonetizationOffer, haraProposalScore,
  isRevenueModuleKey, rankExpansionOpportunities, rankTrendSignals, scoreSalesOpportunity,
  REVENUE_MODULES, type RevenueModuleKey,
} from "../lib/revenue-modules-logic";
import { getDb } from "./db";
import { crossSellOverview, expansionOverview, haraOverview, saasOverview, subscriptionsOverview } from "./revenue-command-service";
import { revenueOsV2Overview } from "./revenue-os-v2";

export type ModuleStatus = "ready" | "not-configured" | "unavailable";
export type ModuleOverviewEntry = { key: string; status: ModuleStatus; errorCode: string | null; data: unknown | null };

function errorCodeOf(error: unknown): string {
  if (error instanceof TRPCError) return error.code;
  if (error && typeof error === "object" && "code" in error) return String((error as { code?: unknown }).code ?? "UNKNOWN");
  return "UNKNOWN";
}
function statusOf(error: unknown): ModuleStatus {
  return error instanceof TRPCError && error.code === "PRECONDITION_FAILED" ? "not-configured" : "unavailable";
}
/** Ein Modul einzeln laden — Fehler werden als Status zurückgegeben, nicht geworfen. */
async function loadModule(key: string, loader: () => Promise<unknown>): Promise<ModuleOverviewEntry> {
  try {
    return { key, status: "ready", errorCode: null, data: await loader() };
  } catch (error) {
    return { key, status: statusOf(error), errorCode: errorCodeOf(error), data: null };
  }
}

export type RevenueModulesOverview = {
  modules: ModuleOverviewEntry[];
  metrics: unknown[] | null;
  metricsStatus: ModuleStatus;
  decisions: unknown[] | null;
  decisionsStatus: ModuleStatus;
  summary: {
    totalModules: number; readyCount: number; notConfiguredCount: number; unavailableCount: number;
    statuses: { key: string; status: ModuleStatus }[];
  };
  generatedAt: string;
};

/**
 * Kombinierte Overview: jedes Bestand-Modul einzeln try/catch, dazu
 * revenue_metrics (letzte 50) und decisions (letzte 20). Ohne DB:
 * metrics/decisions not-configured, NICHT werfen.
 */
export async function revenueModulesOverview(): Promise<RevenueModulesOverview> {
  const [hara, saas, subscriptions, crossSell, expansion, v2] = await Promise.all([
    loadModule("hara", haraOverview),
    loadModule("saas", saasOverview),
    loadModule("subscriptions", subscriptionsOverview),
    loadModule("crossSell", crossSellOverview),
    loadModule("expansion", expansionOverview),
    loadModule("revenueOsV2", revenueOsV2Overview),
  ]);
  const modules = [hara, saas, subscriptions, crossSell, expansion, v2];
  let metrics: unknown[] | null = null;
  let metricsStatus: ModuleStatus = "ready";
  let recentDecisions: unknown[] | null = null;
  let decisionsStatus: ModuleStatus = "ready";
  try {
    const db = await getDb();
    if (!db) {
      metricsStatus = "not-configured";
      decisionsStatus = "not-configured";
    } else {
      const [metricRows, decisionRows] = await Promise.all([
        db.select().from(revenueMetrics).orderBy(desc(revenueMetrics.createdAt), desc(revenueMetrics.id)).limit(50),
        db.select().from(decisions).orderBy(desc(decisions.createdAt), desc(decisions.id)).limit(20),
      ]);
      metrics = metricRows;
      recentDecisions = decisionRows;
    }
  } catch (error) {
    metricsStatus = statusOf(error);
    decisionsStatus = statusOf(error);
  }
  const statuses = modules.map((m) => ({ key: m.key, status: m.status }));
  return {
    modules, metrics, metricsStatus, decisions: recentDecisions, decisionsStatus,
    summary: {
      totalModules: modules.length,
      readyCount: statuses.filter((s) => s.status === "ready").length,
      notConfiguredCount: statuses.filter((s) => s.status === "not-configured").length,
      unavailableCount: statuses.filter((s) => s.status === "unavailable").length,
      statuses,
    },
    generatedAt: new Date().toISOString(),
  };
}
/** Letzte Kennzahlen (Default 50, max. 200). Ohne DB: PRECONDITION_FAILED. */
export async function listRevenueMetrics(limit = 50) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Datenbank ist nicht konfiguriert. Kennzahlen nicht verfuegbar." });
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit) || 50));
  return db.select().from(revenueMetrics).orderBy(desc(revenueMetrics.createdAt), desc(revenueMetrics.id)).limit(safeLimit);
}

export type RecordRevenueMetricInput = {
  metricKey: string; valueCents?: number | null; value?: number | null; period?: string; metadata?: Record<string, unknown>;
};

/**
 * Kennzahl idempotent speichern: onConflictDoNothing auf metricKey (unique),
 * danach Select — wie das ai-influenza-profit-service-Muster.
 * Ohne DB: PRECONDITION_FAILED.
 */
export async function recordRevenueMetric(input: RecordRevenueMetricInput, _unused: unknown = null, _unused2: unknown = null) {
  const metricKey = String(input.metricKey ?? "").trim();
  if (metricKey.length < 1 || metricKey.length > 120) throw new TRPCError({ code: "BAD_REQUEST", message: "metricKey muss 1-120 Zeichen lang sein." });
  const period = String(input.period ?? "").trim() || "day";
  if (period.length > 24) throw new TRPCError({ code: "BAD_REQUEST", message: "period darf maximal 24 Zeichen lang sein." });
  const valueCents = input.valueCents === null || input.valueCents === undefined ? null : Math.round(Number(input.valueCents));
  if (valueCents !== null && !Number.isFinite(valueCents)) throw new TRPCError({ code: "BAD_REQUEST", message: "valueCents muss eine Zahl sein." });
  const value = input.value === null || input.value === undefined ? null : Number(input.value);
  if (value !== null && !Number.isFinite(value)) throw new TRPCError({ code: "BAD_REQUEST", message: "value muss eine Zahl sein." });
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Datenbank ist nicht konfiguriert. Kennzahl kann nicht gespeichert werden." });
  await db.insert(revenueMetrics)
    .values({ metricKey, valueCents, value: value === null ? null : String(value), period, metadata: input.metadata ?? {} })
    .onConflictDoNothing({ target: revenueMetrics.metricKey });
  const [row] = await db.select().from(revenueMetrics).where(eq(revenueMetrics.metricKey, metricKey)).limit(1);
  if (!row) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Kennzahl konnte nicht geladen werden." });
  return row;
}
/**
 * Reine Modul-Analyse ohne DB: ruft die passende Logik-Funktion mit den
 * übergebenen Kennzahlen auf. Unbekanntes Modul -> BAD_REQUEST.
 */
export async function analyzeModule(input: { module: string; metrics: Record<string, unknown> }, _unused: unknown = null, _unused2: unknown = null) {
  if (!isRevenueModuleKey(input.module)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Unbekanntes Revenue-Modul: ${String(input.module)}` });
  }
  const module = input.module as RevenueModuleKey;
  const m = (input.metrics ?? {}) as Record<string, any>;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  switch (module) {
    case "sales":
      return { module, result: scoreSalesOpportunity({ clicks: n(m.clicks), conversions: n(m.conversions), revenueCents: n(m.revenueCents) }) };
    case "funnel":
      return { module, result: buildFunnelPlan({ audience: typeof m.audience === "string" ? m.audience : undefined, offer: typeof m.offer === "string" ? m.offer : undefined }) };
    case "monetization":
      return { module, result: evaluateMonetizationOffer({ priceCents: n(m.priceCents), marginPct: n(m.marginPct), conversionProbability: n(m.conversionProbability), effortScore: n(m.effortScore), riskScore: n(m.riskScore), expectedReach: n(m.expectedReach) }) };
    case "hara":
      return { module, result: haraProposalScore({ estimatedMonthlyRevenueCents: n(m.estimatedMonthlyRevenueCents), roiScore: n(m.roiScore), speedScore: n(m.speedScore), automationScore: n(m.automationScore) }) };
    case "revenueAnalyst":
      return { module, result: detectRevenueAnomaly({ currentCents: n(m.currentCents), previousAvgCents: n(m.previousAvgCents) }) };
    case "trendAnalyst":
      return { module, result: rankTrendSignals(Array.isArray(m.signals) ? m.signals : []) };
    case "expansionScanner":
      return { module, result: rankExpansionOpportunities(Array.isArray(m.chancen) ? m.chancen : []) };
    default:
      throw new TRPCError({ code: "BAD_REQUEST", message: `Unbekanntes Revenue-Modul: ${module}` });
  }
}

export { REVENUE_MODULES };
