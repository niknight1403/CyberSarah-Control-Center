/** Sprint 17 — Revenue Analytics, Persistenz. Fail-Closed ohne DB. */
import { TRPCError } from "@trpc/server";
import { revenueAttributionEvents, revenueCostEvents, revenueMetrics, revenueOffers } from "../drizzle/schema";
import { buildRevenueAnalytics, detectStalledOffers, rankOffersByScore } from "../lib/revenue-analytics-logic";
import { getDb } from "./db";
async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Datenbank ist nicht konfiguriert. Revenue-Daten nicht verfuegbar." });
  return db;
}
async function loadAll() {
  const db = await requireDb();
  const [offers, attribution, costs, metrics] = await Promise.all([
    db.select().from(revenueOffers), db.select().from(revenueAttributionEvents),
    db.select().from(revenueCostEvents), db.select().from(revenueMetrics),
  ]);
  return { offers, attribution, costs, metrics };
}
export async function getRevenueAnalytics() {
  const { offers, attribution, costs, metrics } = await loadAll();
  return buildRevenueAnalytics({ offers: offers.map((o) => ({ ...o })), attribution: attribution.map((e) => ({ ...e })), costs: costs.map((c) => ({ ...c })), metrics: metrics.map((m) => ({ ...m, value: m.value == null ? null : Number(m.value) })) });
}

export async function listTopOffers(limit = 10) {
  const { offers, attribution } = await loadAll();
  const enriched = offers.map((o) => {
    // Attribution ist per content/persona verknuepft, nicht per Offer:
    // pro Offer ehrlich 0 statt erfundener Zuordnung (Ranking via Margin/Preis).
    const evts: typeof attribution = [];
    const revenueCents = evts.filter((e) => e.eventType === "purchase").reduce((s, e) => s + Math.max(0, e.valueCents), 0);
    return { ...o, revenueCents, conversions: evts.filter((e) => e.eventType === "purchase").length, lastEventAt: evts.length ? String(evts[evts.length - 1].occurredAt) : null };
  });
  return rankOffersByScore(enriched).slice(0, Math.max(1, Math.min(100, Math.floor(limit) || 10)));
}
export async function detectStalled(limit = 10, days = 7) {
  const top = await listTopOffers(100);
  return detectStalledOffers(top, days).slice(0, Math.max(1, Math.min(100, Math.floor(limit) || 10)));
}