/**
 * Sprint 27 — Revenue Forecast.
 * Liest nur revenue_metrics/attribution/cost/jobs, rechnet via lib.
 * Fail-closed ohne DB. Annahmen bleiben in lib sichtbar (basis/notes).
 */
import { desc } from "drizzle-orm";
import {
  revenueAttributionEvents,
  revenueCostEvents,
  revenueJobs,
  revenueMetrics,
} from "../drizzle/schema";
import { forecast, projectNewCustomers, type ForecastInput } from "../lib/revenue-forecast-logic";
import { funnelRates, type KpiId } from "../lib/kpi-weekly-logic";
import { getDb } from "./db";

const KPI_IDS: KpiId[] = [
  "checkouts_started",
  "checkouts_completed",
  "intro_requests",
  "intro_calls_held",
];

const num = (v: string | null | undefined) => {
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) ? n : 0;
};
/** Kait: nur wenige, dokumentierte metricKeys; unbekannte Keys werden ignoriert. */
export function totalsFromMetrics(rows: Array<{ metricKey: string; value: string | null; valueCents: number | null }>): Record<KpiId, number> {
  const totals: Record<KpiId, number> = {
    checkouts_started: 0, checkouts_completed: 0, intro_requests: 0, intro_calls_held: 0,
  };
  for (const row of rows) {
    if ((KPI_IDS as string[]).includes(row.metricKey)) {
      totals[row.metricKey as KpiId] += row.valueCents ?? num(row.value);
    }
  }
  return totals;
}
export async function getRevenueForecast(paidFromCalls: number | null = null) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfügbar.");
  const [metricRows, attrRows, costRows, jobRows] = await Promise.all([
    db.select().from(revenueMetrics).orderBy(desc(revenueMetrics.updatedAt)).limit(1000),
    db.select().from(revenueAttributionEvents).orderBy(desc(revenueAttributionEvents.occurredAt)).limit(1000),
    db.select().from(revenueCostEvents).orderBy(desc(revenueCostEvents.occurredAt)).limit(1000),
    db.select().from(revenueJobs).orderBy(desc(revenueJobs.createdAt)).limit(1000),
  ]);
  const totals = totalsFromMetrics(metricRows);
  const measured = funnelRates(totals, paidFromCalls);
  const paidCustomers = attrRows.filter((e) => e.eventType === "purchase").length;
  const input: ForecastInput = { totals, measured, paidCustomers, paidFromCalls };
  const result = forecast(input);
  return {
    result,
    projection: projectNewCustomers(input),
    costsCents: costRows.reduce((s, c) => s + c.amountCents, 0),
    jobCounts: jobRows.reduce<Record<string, number>>((acc, j) => { acc[j.status] = (acc[j.status] ?? 0) + 1; return acc; }, {}),
    guardrails: "Annahmen stehen in basis/notes; keine erfundenen Zahlen, kein Auto-Approve.",
  };
}

