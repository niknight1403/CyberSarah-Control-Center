/**
 * Sprint 17 — Revenue Analytics, reine Logik. Nur echte Zahlen aus
 * Inputs; null wenn Daten fehlen. Keine erfundenen Prognosen.
 * Wiederverwendet profitGuard/evaluateCommercial aus revenue-os-v2.
 */
import { profitGuard } from "./revenue-os-v2-logic";

export type OfferLike = { id?: number; kind?: string; name?: string; status?: string; priceCents?: number | null; marginPct?: number | null; revenueCents?: number; conversions?: number; clicks?: number; leads?: number; lastEventAt?: string | Date | null; createdAt?: string | Date | null; updatedAt?: string | Date | null };
export type AttributionLike = { eventType: string; valueCents?: number | null; offerId?: number | null; kind?: string | null };
export type CostLike = { amountCents: number; category?: string | null };
export type MetricLike = { metricKey: string; valueCents?: number | null; value?: string | number | null };
export type AnalyticsInput = { offers: OfferLike[]; attribution: AttributionLike[]; costs: CostLike[]; metrics: MetricLike[] };
export type RevenueAnalytics = { mrrEur: number | null; revenueCents: number | null; cacCents: number | null; marginPct: number | null; conversionRate: number | null; byKind: Record<string, number> };
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
export function buildRevenueAnalytics(input: AnalyticsInput): RevenueAnalytics {
  const attribution = input.attribution ?? [];
  const purchases = attribution.filter((e) => e.eventType === "purchase");
  const refunds = attribution.filter((e) => e.eventType === "refund");
  const revenueCents = attribution.length ? purchases.reduce((s, e) => s + Math.max(0, e.valueCents ?? 0), 0) - refunds.reduce((s, e) => s + Math.max(0, e.valueCents ?? 0), 0) : null;
  const costs = (input.costs ?? []).reduce((s, c) => s + Math.max(0, c.amountCents ?? 0), 0);
  const guard = revenueCents === null ? null : profitGuard({ revenueCents, variableCostCents: costs, apiCostCents: 0, refundsCents: 0, customers: purchases.length, leads: attribution.filter((e) => e.eventType === "lead").length });
  const mrrMetric = (input.metrics ?? []).find((m) => m.metricKey === "mrr" || m.metricKey === "mrr_cents");
  const mrrRaw = mrrMetric ? (num(mrrMetric.valueCents) ?? num(mrrMetric.value)) : null;
  const leads = attribution.filter((e) => e.eventType === "lead").length;
  const byKind: Record<string, number> = {};
  for (const e of purchases) { const k = e.kind ?? "unknown"; byKind[k] = (byKind[k] ?? 0) + Math.max(0, e.valueCents ?? 0); }
  return { mrrEur: mrrRaw === null ? null : Number((mrrRaw / 100).toFixed(2)), revenueCents, cacCents: guard?.cacCents ?? null, marginPct: guard?.marginPct ?? null, conversionRate: leads > 0 ? Number((purchases.length / leads).toFixed(4)) : null, byKind };
}
export function rankOffersByScore(offers: OfferLike[]): Array<OfferLike & { score: number }> {
  return [...offers].map((o) => {
    const revenue = o.revenueCents ?? 0; const conv = o.conversions ?? 0;
    const score = Math.round((o.marginPct ?? 0) * 0.5 + Math.log10(1 + Math.max(0, revenue)) * 10 + conv * 5);
    return { ...o, score };
  }).sort((a, b) => b.score - a.score || (b.revenueCents ?? 0) - (a.revenueCents ?? 0));
}
export function detectStalledOffers(offers: OfferLike[], days: number, now: Date = new Date()): Array<OfferLike & { ageDays: number }> {
  const d = Math.max(1, Math.floor(days) || 7);
  const cutoff = now.getTime() - d * 86400000;
  return offers.filter((o) => {
    const t = new Date(o.lastEventAt ?? o.updatedAt ?? o.createdAt ?? 0).getTime();
    return !Number.isFinite(t) || t < cutoff;
  }).map((o) => { const t = new Date(o.lastEventAt ?? o.updatedAt ?? o.createdAt ?? 0).getTime(); return { ...o, ageDays: Number.isFinite(t) ? Math.floor((now.getTime() - t) / 86400000) : d }; }).sort((a, b) => b.ageDays - a.ageDays);
}