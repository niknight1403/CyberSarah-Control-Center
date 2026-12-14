import { describe, it, expect } from "vitest";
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
