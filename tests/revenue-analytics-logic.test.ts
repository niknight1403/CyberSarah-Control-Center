import { afterEach, describe, expect, it, vi } from "vitest";
import { buildRevenueAnalytics, detectStalledOffers, rankOffersByScore } from "../lib/revenue-analytics-logic";
import { getRevenueAnalytics } from "../server/revenue-analytics-service";
afterEach(() => vi.unstubAllEnvs());
describe("Revenue Analytics (Sprint 17)", () => {
  it("null bei fehlenden Daten, keine erfundenen Zahlen", () => {
    const r = buildRevenueAnalytics({ offers: [], attribution: [], costs: [], metrics: [] });
    expect(r).toEqual({ mrrEur: null, revenueCents: null, cacCents: null, marginPct: null, conversionRate: null, byKind: {} });
  });
  it("rechnet Umsatz/CAC/Marge/Conversion aus echten Events", () => {
    const r = buildRevenueAnalytics({
      offers: [{ id: 1, kind: "kurs" }], costs: [{ amountCents: 1000 }],
      attribution: [
        { eventType: "lead", valueCents: 0 }, { eventType: "lead", valueCents: 0 },
        { eventType: "purchase", valueCents: 5000, kind: "kurs" },
      ],
      metrics: [{ metricKey: "mrr", valueCents: 12000 }],
    });
    expect(r.revenueCents).toBe(5000); expect(r.cacCents).toBe(1000); expect(r.marginPct).toBe(80);
    expect(r.conversionRate).toBe(0.5); expect(r.mrrEur).toBe(120); expect(r.byKind).toEqual({ kurs: 5000 });
  });
  it("rankOffersByScore sortiert absteigend, detectStalled findet alte Offers", () => {
    const now = new Date("2026-01-15T00:00:00Z");
    const offers = [
      { id: 1, marginPct: 10, revenueCents: 100, conversions: 1, updatedAt: "2026-01-14" },
      { id: 2, marginPct: 90, revenueCents: 100000, conversions: 20, updatedAt: "2025-12-01" },
    ];
    expect(rankOffersByScore(offers)[0].id).toBe(2);
    const stalled = detectStalledOffers(offers, 7, now);
    expect(stalled.map((o) => o.id)).toEqual([2]); expect(stalled[0].ageDays).toBeGreaterThan(7);
  });
  it("ohne DB PRECONDITION_FAILED", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(getRevenueAnalytics()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});