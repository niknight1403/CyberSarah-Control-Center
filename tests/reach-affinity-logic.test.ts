// Tests für Reach-Affinity-Logik und Fail-Closed-Verhalten ohne DB.
import { describe, expect, it, vi, afterEach } from "vitest";
import {
  REACH_AUTOPILOT_STEPS,
  REACH_AUTOPILOT_LABELS,
  buildReachPlan,
  scoreAffinity,
  planReachOrders,
  validateReachRun,
  summarizeReach,
} from "../lib/reach-affinity-logic";
import { runReachAutopilot, listReachOrders, getReachStatus } from "../server/reach-affinity-service";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Reach-Autopilot Schritte und Plan", () => {
  it("enthält alle fünf Schritte mit Labels", () => {
    expect(REACH_AUTOPILOT_STEPS).toEqual(["reach_plan", "affinity_score", "order_create", "publishing_request", "learn"]);
    expect(REACH_AUTOPILOT_LABELS.reach_plan).toBeTruthy();
  });
  it("blockiert bei aktivem Kill-Switch", () => {
    const plan = buildReachPlan({ killSwitchActive: true });
    expect(plan.blocked).toBe(true);
    expect(plan.blockReason).toBeTruthy();
    expect(plan.steps.every((s) => !s.ready)).toBe(true);
  });
  it("ist ohne Kill-Switch bereit", () => {
    const plan = buildReachPlan({ killSwitchActive: false });
    expect(plan.blocked).toBe(false);
    expect(plan.steps).toHaveLength(5);
    expect(plan.steps.every((s) => s.ready)).toBe(true);
  });
});

describe("scoreAffinity, planReachOrders, validate und summarize", () => {
  it("clampet Affinität auf 0..100", () => {
    expect(scoreAffinity({ matchScore: 100, platformScore: 100, performanceBonus: 100 })).toBe(100);
    expect(scoreAffinity({ matchScore: 0, platformScore: 0, performanceBonus: 0 })).toBe(0);
    expect(scoreAffinity({ matchScore: 80, platformScore: 50, performanceBonus: 10 })).toBe(64);
  });
  it("dedupliziert und begrenzt Aufträge", () => {
    const orders = planReachOrders({
      products: [{ name: "Glow Serum" }],
      personas: ["nova", "mira"],
      existingOrderKeys: ["reach-order:nova:glow-serum"],
      maxPerRun: 2,
    });
    expect(orders).toHaveLength(1);
    expect(orders.map((o) => o.dedupeKey)).toEqual(["reach-order:mira:glow-serum"]);
    expect(orders[0].data).toMatchObject({ persona: "mira", product: "Glow Serum" });
  });
  it("weist force+dryRun zurück und summiert Kennzahlen", () => {
    expect(validateReachRun({ force: true, dryRun: true }).ok).toBe(false);
    expect(validateReachRun({ dryRun: true }).ok).toBe(true);
    expect(summarizeReach({ orders: [{ affinity: 80 }, { affinity: 60 }], publishingRequests: [{}], attribution: [] })).toEqual({
      ordersCreated: 2,
      pendingApprovals: 1,
      totalReachIndex: 140,
      avgAffinity: 70,
    });
  });
});

describe("Fail-Closed ohne DB", () => {
  it("wirft PRECONDITION_FAILED ohne DATABASE_URL", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(runReachAutopilot({})).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(listReachOrders()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(getReachStatus()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});

describe("reach planning guardrails", () => {
  it("uses real persona IDs, rejects unknown personas and never exceeds the cap", () => {
    expect(planReachOrders({ products: [{ name: "KI SaaS Studio" }], personas: ["fake"], maxPerRun: 20 })).toEqual([]);
    const orders = planReachOrders({ products: [{ name: "KI SaaS Studio" }], maxPerRun: 2 });
    expect(orders).toHaveLength(2);
    expect(orders.every(o => o.goal === "wachstum" && !/^\d+$/.test(o.persona))).toBe(true);
    expect(planReachOrders({ products: [{ name: "KI SaaS Studio" }], maxPerRun: 0 })).toEqual([]);
  });
});
