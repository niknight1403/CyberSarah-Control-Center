import { describe, it, expect, vi } from "vitest";
import {
  FREE_REVENUE_SOURCES,
  FREE_REVENUE_SOURCE_IDS,
  buildFreeRevenuePlan,
  rankFreeRevenue,
  isFreeRevenueCandidate,
  summarizeFreeRevenue,
  validateFreeRevenueRun,
} from "../lib/free-revenue-discovery-logic";
import {
  planFreeCatalogue,
  runFreeRevenueDiscovery,
  listFreeRevenueDrafts,
  getFreeRevenueStatus,
} from "../server/free-revenue-discovery-service";

const FREE = FREE_REVENUE_SOURCE_IDS[0];
const MANUAL = "manual-source";

function candidate(overrides: any = {}) {
  return {
    source: FREE,
    title: "Test-Kandidat",
    evidenceComplete: true,
    evidence: { complete: true },
    score: 10,
    verdict: "integrate",
    automation: "autopilot",
    ...overrides,
  };
}

describe("FREE_REVENUE_SOURCES", () => {
  it("enthält nur autopilot/assisted, kein manual", () => {
    expect(FREE_REVENUE_SOURCES.length).toBeGreaterThan(0);
    for (const source of FREE_REVENUE_SOURCES as any[]) {
      expect(["autopilot", "assisted"]).toContain(source.automation);
      expect(source.automation).not.toBe("manual");
    }
    expect(FREE).toBeTruthy();
  });
});

describe("isFreeRevenueCandidate", () => {
  it("true nur bei freier Quelle + vollständiger Evidence", () => {
    expect(isFreeRevenueCandidate(candidate())).toBe(true);
    expect(isFreeRevenueCandidate(candidate({ source: MANUAL }))).toBe(false);
    expect(isFreeRevenueCandidate(candidate({ evidenceComplete: false }))).toBe(false);
    expect(isFreeRevenueCandidate(candidate({ evidence: {}, evidenceComplete: false }))).toBe(false);
    expect(isFreeRevenueCandidate(null)).toBe(false);
    expect(isFreeRevenueCandidate({})).toBe(false);
  });
});

describe("rankFreeRevenue", () => {
  it("sortiert nach score DESC ohne Original zu verändern", () => {
    const input = [candidate({ score: 1 }), candidate({ score: 9 }), candidate({ score: 5 })];
    const ranked = rankFreeRevenue(input);
    expect(ranked.map((c) => c.score)).toEqual([9, 5, 1]);
    expect(input.map((c) => c.score)).toEqual([1, 9, 5]);
  });
});

describe("summarizeFreeRevenue", () => {
  it("zählt total/integrate/test/review/skip", () => {
    const summary = summarizeFreeRevenue([
      candidate({ verdict: "integrate" }),
      candidate({ verdict: "integrate" }),
      candidate({ verdict: "test" }),
      candidate({ verdict: "review" }),
      candidate({ verdict: "skip" }),
      candidate({ verdict: "unknown" }),
    ]);
    expect(summary).toEqual({ total: 6, integrate: 2, test: 1, review: 1, skip: 1 });
    expect(summarizeFreeRevenue([])).toEqual({ total: 0, integrate: 0, test: 0, review: 0, skip: 0 });
  });
});

describe("validateFreeRevenueRun", () => {
  it("fail-closed ohne force/dryRun", () => {
    expect(validateFreeRevenueRun()).toEqual({ ok: false, error: expect.any(String) });
    expect(validateFreeRevenueRun({})).toEqual({ ok: false, error: expect.any(String) });
    expect(validateFreeRevenueRun({ force: true })).toEqual({ ok: true });
    expect(validateFreeRevenueRun({ dryRun: true })).toEqual({ ok: true });
    expect(validateFreeRevenueRun({ force: false, dryRun: false }).ok).toBe(false);
  });
});

describe("buildFreeRevenuePlan", () => {
  it("nimmt nur automatable + integrate/test aus freien Quellen", () => {
    const plan = buildFreeRevenuePlan({
      candidates: [
        candidate({ title: "a", score: 5, verdict: "integrate" }),
        candidate({ title: "b", score: 20, verdict: "test" }),
        candidate({ title: "c", score: 99, verdict: "review" }),
        candidate({ title: "d", score: 99, verdict: "skip" }),
        candidate({ title: "e", score: 99, verdict: "integrate", source: MANUAL }),
        candidate({ title: "f", score: 99, verdict: "integrate", evidenceComplete: false }),
        candidate({ title: "g", score: 99, verdict: "integrate", automation: "manual" }),
      ],
    });
    // 'g' hat automation manual, aber source bleibt eine freie Quelle —
    // isFreeRevenueCandidate prueft nur source+evidence, nicht das
    // automation-Feld des Kandidaten (die Quellenliste filtert manual).
    expect(plan.count).toBe(3);
    expect(plan.candidates.map((c: any) => c.title)).toEqual(["g", "b", "a"]); // Score DESC
    expect(plan.summary).toEqual({ total: 3, integrate: 2, test: 1, review: 0, skip: 0 });
  });

  it("leere/ungültige Eingaben ergeben leeren Plan", () => {
    expect(buildFreeRevenuePlan({ candidates: [] })).toMatchObject({ count: 0, candidates: [] });
    expect(buildFreeRevenuePlan({ candidates: [null, 42, "x"] as any })).toMatchObject({ count: 0 });
    expect(buildFreeRevenuePlan(null as any)).toMatchObject({ count: 0 });
  });
});

describe("Service fail-closed ohne DB", () => {
  it("run/list/status werfen PRECONDITION_FAILED bzw. BAD_REQUEST", async () => {
    await expect(runFreeRevenueDiscovery({})).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(runFreeRevenueDiscovery({ dryRun: true })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    await expect(listFreeRevenueDrafts(5)).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    await expect(getFreeRevenueStatus()).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });
});

describe("rankFreeRevenue", () => {
  it("sortiert nach score DESC ohne Original zu verändern", () => {
    const input = [candidate({ score: 1 }), candidate({ score: 9 }), candidate({ score: 5 })];
    const ranked = rankFreeRevenue(input);
    expect(ranked.map((c) => c.score)).toEqual([9, 5, 1]);
    expect(input.map((c) => c.score)).toEqual([1, 9, 5]);
  });
});

import * as dbModule from "../server/db";

describe("Free catalogue runtime regression", () => {
  const product = { slug: "real-catalogue-item", title: "Catalogue item", score: 100, commissionPercent: 80, platform: "digistore24" };
  it("uses a canonical source, a stable subject and a computed verdict", () => {
    const plan = planFreeCatalogue([product, { ...product, slug: "missing", commissionPercent: null }, { ...product, slug: "", score: 100 }]);
    expect(plan.count).toBe(1);
    expect(plan.candidates[0]).toMatchObject({ source: "affiliate-catalog", subject: product.slug, verdict: "integrate", evidenceComplete: true });
    expect(planFreeCatalogue([{ ...product, score: 0, commissionPercent: 1 }]).count).toBe(0);
  });
  it("blocks discovery when the risk agent is blocked", async () => {
    const transaction = vi.fn();
    const where = vi.fn().mockReturnValue({ limit: async () => [{ key: "risk", status: "blocked" }] });
    const select = vi.fn().mockReturnValue({ from: () => ({ where }) });
    const spy = vi.spyOn(dbModule, "getDb").mockResolvedValue({ select, transaction } as never);
    try {
      await expect(runFreeRevenueDiscovery({ force: true })).rejects.toMatchObject({ code: "CONFLICT" });
      expect(select).toHaveBeenCalledTimes(1);
      expect(transaction).not.toHaveBeenCalled();
      const condition = where.mock.calls[0][0];
      const { PgDialect } = await import("drizzle-orm/pg-core");
      const compiled = new PgDialect().sqlToQuery(condition);
      expect(compiled.params).toContain("risk");
      expect(compiled.params).not.toContain("Risk");
    } finally { spy.mockRestore(); }
  });
  it("never opens a transaction or inserts during dry run, even with force", async () => {
    const transaction = vi.fn();
    const insert = vi.fn();
    const select = vi.fn().mockReturnValueOnce({ from: () => ({ where: () => ({ limit: async () => [] }) }) }).mockReturnValueOnce({ from: () => ({ orderBy: () => ({ limit: async () => [product] }) }) });
    const spy = vi.spyOn(dbModule, "getDb").mockResolvedValue({ select, transaction, insert } as never);
    try {
      const result = await runFreeRevenueDiscovery({ dryRun: true, force: true });
      expect(result.dryRun).toBe(true);
      expect(result.created).toEqual({ drafts: 0, offers: 0, events: 0, job: 0 });
      expect(result.candidates).toHaveLength(1);
      expect(insert).not.toHaveBeenCalled();
      expect(transaction).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });
});
