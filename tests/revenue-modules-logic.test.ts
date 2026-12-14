import { afterEach, describe, expect, it, vi } from "vitest";

import {
  REVENUE_MODULE_KEYS, REVENUE_MODULES, buildFunnelPlan, detectRevenueAnomaly,
  evaluateMonetizationOffer, haraProposalScore, isRevenueModuleKey,
  listRevenueModulesInOrder, rankExpansionOpportunities, rankTrendSignals, scoreSalesOpportunity,
} from "../lib/revenue-modules-logic";
import { revenueModulesRouter } from "../server/revenue-modules-router";
import { recordRevenueMetric, revenueModulesOverview } from "../server/revenue-modules-service";
import type { TrpcContext } from "../server/_core/context";

const ctx = (role: "admin" | "user" | null): TrpcContext => ({
  user: role ? { role, openId: "test-open-id" } as NonNullable<TrpcContext["user"]> : null,
  req: { headers: {} } as TrpcContext["req"],
  res: { locals: {} } as TrpcContext["res"],
}) as TrpcContext;

describe("Revenue-Fachmodule: Keys", () => {
  it("definiert exakt die 7 Keys in Reihenfolge", () => {
    expect(REVENUE_MODULE_KEYS).toEqual(["sales", "funnel", "monetization", "hara", "revenueAnalyst", "trendAnalyst", "expansionScanner"]);
    expect(REVENUE_MODULES.map((m) => m.key)).toEqual([...REVENUE_MODULE_KEYS]);
    expect(REVENUE_MODULES.map((m) => m.order)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(listRevenueModulesInOrder().map((m) => m.order)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    for (const m of REVENUE_MODULES) { expect(m.name.length).toBeGreaterThan(0); expect(m.description.length).toBeGreaterThan(0); }
  });
  it("isRevenueModuleKey erkennt nur gueltige Keys", () => {
    expect(isRevenueModuleKey("sales")).toBe(true);
    expect(isRevenueModuleKey("expansionScanner")).toBe(true);
    expect(isRevenueModuleKey("trading")).toBe(false);
    expect(isRevenueModuleKey("")).toBe(false);
    expect(isRevenueModuleKey(null)).toBe(false);
  });
});

describe("scoreSalesOpportunity", () => {
  it("berechnet Conversion und Score deterministisch", () => {
    const r = scoreSalesOpportunity({ clicks: 100, conversions: 10, revenueCents: 10000 });
    expect(r.conversionRatePct).toBe(10);
    expect(r.score).toBeGreaterThanOrEqual(0);
    expect(r.score).toBeLessThanOrEqual(100);
    expect(r.headlineDirection.length).toBeGreaterThan(0);
    expect(r.ctaDirection.length).toBeGreaterThan(0);
  });
  it("0 Klicks -> Rate 0, kein NaN/Infinity", () => {
    const r = scoreSalesOpportunity({ clicks: 0, conversions: 0, revenueCents: 0 });
    expect(r.conversionRatePct).toBe(0);
    expect(Number.isFinite(r.score)).toBe(true);
    expect(r.score).toBe(0);
  });
  it("negative Werte werden auf 0 geclampt", () => {
    const r = scoreSalesOpportunity({ clicks: -5, conversions: -1, revenueCents: -100 });
    expect(r.conversionRatePct).toBe(0);
    expect(r.score).toBe(0);
  });
  it("hohe Conversion + Umsatz ergibt hohen Score, clamp bei 100", () => {
    const r = scoreSalesOpportunity({ clicks: 100, conversions: 100, revenueCents: 1_000_000_000 });
    expect(r.conversionRatePct).toBe(100);
    expect(r.score).toBeLessThanOrEqual(100);
    expect(r.score).toBeGreaterThanOrEqual(90);
  });
});

describe("buildFunnelPlan", () => {
  it("liefert 5 Phasen in Reihenfolge mit Deliverables", () => {
    const plan = buildFunnelPlan({ audience: "Gruender", offer: "KI-Kurs" });
    expect(plan.audience).toBe("Gruender");
    expect(plan.offer).toBe("KI-Kurs");
    expect(plan.phases.map((p) => p.key)).toEqual(["leadMagnet", "landing", "checkout", "upsell", "retention"]);
    for (const p of plan.phases) expect(p.deliverables.length).toBeGreaterThan(0);
  });
  it("leere Eingabe ergibt Hypothesen-Platzhalter", () => {
    const plan = buildFunnelPlan({});
    expect(plan.audience.length).toBeGreaterThan(0);
    expect(plan.offer.length).toBeGreaterThan(0);
  });
});

describe("evaluateMonetizationOffer", () => {
  it("liefert Commercial-Ergebnis plus Einordnung", () => {
    const r = evaluateMonetizationOffer({ priceCents: 19700, marginPct: 80, conversionProbability: 0.2, effortScore: 5, riskScore: 20, expectedReach: 1000 });
    expect(r.expectedRevenueCents).toBeGreaterThan(0);
    expect(r.expectedProfitCents).toBeGreaterThan(0);
    expect(["attraktiv", "pruefen", "zurueckstellen"]).toContain(r.verdict);
  });
  it("0/negative Eingaben erzeugen keine erfundenen Einnahmen", () => {
    const r = evaluateMonetizationOffer({ priceCents: -100, marginPct: -5, conversionProbability: 0, effortScore: 0, riskScore: 999, expectedReach: -1 });
    expect(r.expectedRevenueCents).toBe(0);
    expect(r.verdict).toBe("zurueckstellen");
  });
});

describe("haraProposalScore (Schwellen 40/70)", () => {
  it("hohe Scores -> propose", () => {
    const r = haraProposalScore({ estimatedMonthlyRevenueCents: 500000, roiScore: 90, speedScore: 90, automationScore: 90 });
    expect(r.totalScore).toBeGreaterThanOrEqual(70);
    expect(r.action).toBe("propose");
  });
  it("mittlere Scores -> prioritize", () => {
    const r = haraProposalScore({ estimatedMonthlyRevenueCents: 0, roiScore: 60, speedScore: 60, automationScore: 60 });
    expect(r.action).toBe("prioritize");
  });
  it("schwache Scores -> reject", () => {
    const r = haraProposalScore({ estimatedMonthlyRevenueCents: 0, roiScore: 0, speedScore: 0, automationScore: 0 });
    expect(r.totalScore).toBeLessThan(40);
    expect(r.action).toBe("reject");
  });
  it("Scores werden auf 0..100 geclampt", () => {
    const r = haraProposalScore({ estimatedMonthlyRevenueCents: -100, roiScore: 500, speedScore: -10, automationScore: 200 });
    expect(r.totalScore).toBeGreaterThanOrEqual(0);
    expect(r.totalScore).toBeLessThanOrEqual(100);
    expect(Number.isFinite(r.totalScore)).toBe(true);
  });
});

describe("detectRevenueAnomaly", () => {
  it("starke Abweichung nach oben -> celebrate + anomaly", () => {
    const r = detectRevenueAnomaly({ currentCents: 2000, previousAvgCents: 1000 });
    expect(r.anomaly).toBe(true);
    expect(r.deviationPct).toBe(100);
    expect(r.action).toBe("celebrate");
  });
  it("starke Abweichung nach unten -> investigate", () => {
    const r = detectRevenueAnomaly({ currentCents: 500, previousAvgCents: 1000 });
    expect(r.anomaly).toBe(true);
    expect(r.action).toBe("investigate");
  });
  it("kleine Abweichung -> monitor, keine Anomalie", () => {
    const r = detectRevenueAnomaly({ currentCents: 1010, previousAvgCents: 1000 });
    expect(r.anomaly).toBe(false);
    expect(r.action).toBe("monitor");
  });
  it("ohne Durchschnitt -> deviationPct null", () => {
    const r = detectRevenueAnomaly({ currentCents: 5000, previousAvgCents: 0 });
    expect(r.deviationPct).toBeNull();
    expect(r.anomaly).toBe(false);
    expect(r.action).toBe("monitor");
  });
  it("negative Werte werden geclampt", () => {
    const r = detectRevenueAnomaly({ currentCents: -100, previousAvgCents: -100 });
    expect(r.deviationPct).toBeNull();
  });
});
describe("rankTrendSignals", () => {
  it("sortiert nach Score, Saettigung drueckt, EU hebt", () => {
    const ranked = rankTrendSignals([
      { topic: "saturiert", velocity: 100, engagement: 100, saturation: 100, euRelevance: 0 },
      { topic: "eu-hoffnungstraeger", velocity: 100, engagement: 100, saturation: 0, euRelevance: 100 },
    ]);
    expect(ranked[0]!.topic).toBe("eu-hoffnungstraeger");
    expect(ranked[0]!.score).toBeGreaterThanOrEqual(ranked[1]!.score);
  });
  it("leer/ungueltig -> [], leere Topics gefiltert", () => {
    expect(rankTrendSignals([])).toEqual([]);
    expect(rankTrendSignals(null as unknown as [])).toEqual([]);
    expect(rankTrendSignals([{ topic: "  ", velocity: 1, engagement: 1, saturation: 0, euRelevance: 0 }])).toEqual([]);
  });
  it("negative Werte geclampt, Score 0..100", () => {
    const ranked = rankTrendSignals([{ topic: "x", velocity: -5, engagement: -5, saturation: 500, euRelevance: -50 }]);
    expect(ranked[0]!.score).toBeGreaterThanOrEqual(0);
    expect(ranked[0]!.score).toBeLessThanOrEqual(100);
  });
});

describe("rankExpansionOpportunities", () => {
  it("kostenlos zuerst, dann ROI", () => {
    const ranked = rankExpansionOpportunities([
      { title: "bezahlt", estimatedRevenueCents: 100000, costCents: 10000, sofortStartbar: true },
      { title: "Digistore24 free", estimatedRevenueCents: 80000, costCents: 0, sofortStartbar: true },
      { title: "Copecart free", estimatedRevenueCents: 50000, costCents: 0, sofortStartbar: true },
    ]);
    expect(ranked[0]!.title).toBe("Digistore24 free");
    expect(ranked[1]!.title).toBe("Copecart free");
    expect(ranked[2]!.title).toBe("bezahlt");
    expect(ranked[0]!.roi).toBeNull();
    expect(ranked[2]!.roi).toBe(900);
  });
  it("sofort startbar vor spaeter bei gleicher Kostenbasis", () => {
    const ranked = rankExpansionOpportunities([
      { title: "spaeter", estimatedRevenueCents: 1000, costCents: 0, sofortStartbar: false },
      { title: "sofort", estimatedRevenueCents: 1000, costCents: 0, sofortStartbar: true },
    ]);
    expect(ranked[0]!.title).toBe("sofort");
  });
  it("leer/ungueltig -> [], negative Betraege geclampt", () => {
    expect(rankExpansionOpportunities([])).toEqual([]);
    expect(rankExpansionOpportunities(null as unknown as [])).toEqual([]);
    const ranked = rankExpansionOpportunities([{ title: "neg", estimatedRevenueCents: -100, costCents: -50 }]);
    expect(ranked[0]!.estimatedRevenueCents).toBe(0);
    expect(ranked[0]!.netCents).toBe(0);
  });
});

describe("Revenue-Modules-Router + Service (Fail-Closed)", () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  it("registriert overview/metrics/recordMetric/analyze", () => {
    const caller = revenueModulesRouter.createCaller(ctx("admin"));
    expect(caller.overview).toBeTypeOf("function");
    expect(caller.metrics).toBeTypeOf("function");
    expect(caller.recordMetric).toBeTypeOf("function");
    expect(caller.analyze).toBeTypeOf("function");
  });
  it("verwehrt anonymen und nicht-admin-Zugriff", async () => {
    await expect(revenueModulesRouter.createCaller(ctx(null)).overview()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(revenueModulesRouter.createCaller(ctx("user")).overview()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(revenueModulesRouter.createCaller(ctx("user")).analyze({ module: "sales", metrics: { clicks: 1 } })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("overview ohne DB-Env wirft nicht hart, sondern liefert Modul-Status", async () => {
    vi.stubEnv("REVENUE_OS_DATABASE_URL", "");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    const overview = await revenueModulesRouter.createCaller(ctx("admin")).overview();
    expect(overview.modules.length).toBe(6);
    for (const m of overview.modules) {
      // Bestand-Module werfen ohne DB-Env PRECONDITION_FAILED (not-configured);
      // saasOverview faengt intern ab und meldet Stripe not-configured.
      // revenueOsV2 laeuft ohne DB ueber leere Snapshots und meldet ready mit Nullwerten.
      expect(["ready", "not-configured", "unavailable"]).toContain(m.status);
      if (m.status !== "ready") expect(m.data).toBeNull();
    }
    expect(overview.metrics).toBeNull();
    expect(overview.metricsStatus).toBe("not-configured");
    expect(overview.summary.totalModules).toBe(6);
    expect(overview.summary.readyCount).toBeLessThanOrEqual(1);
    expect(overview.generatedAt.length).toBeGreaterThan(0);
  });
  it("Service-overview ohne DB liefert Status statt Wurf", async () => {
    vi.stubEnv("REVENUE_OS_DATABASE_URL", "");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    const overview = await revenueModulesOverview();
    expect(overview.summary.notConfiguredCount + overview.summary.unavailableCount).toBeGreaterThanOrEqual(5);
    expect(overview.summary.readyCount).toBeLessThanOrEqual(1);
    expect(overview.decisionsStatus).toBe("not-configured");
  });
  it("recordMetric ohne DB -> PRECONDITION_FAILED", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(recordRevenueMetric({ metricKey: "test", valueCents: 100, period: "day" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(revenueModulesRouter.createCaller(ctx("admin")).recordMetric({ metricKey: "test2", valueCents: 100, period: "day" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
  it("analyze nutzt reine Logik ohne DB", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const caller = revenueModulesRouter.createCaller(ctx("admin"));
    const sales = await caller.analyze({ module: "sales", metrics: { clicks: 100, conversions: 10, revenueCents: 10000 } });
    expect(sales.module).toBe("sales");
    expect((sales.result as { conversionRatePct: number }).conversionRatePct).toBe(10);
    const hara = await caller.analyze({ module: "hara", metrics: { estimatedMonthlyRevenueCents: 0, roiScore: 0, speedScore: 0, automationScore: 0 } });
    expect((hara.result as { action: string }).action).toBe("reject");
    const anomaly = await caller.analyze({ module: "revenueAnalyst", metrics: { currentCents: 2000, previousAvgCents: 1000 } });
    expect((anomaly.result as { anomaly: boolean }).anomaly).toBe(true);
    const funnel = await caller.analyze({ module: "funnel", metrics: { audience: "Gruender", offer: "KI-Kurs" } });
    expect((funnel.result as { phases: unknown[] }).phases.length).toBe(5);
  });
});

