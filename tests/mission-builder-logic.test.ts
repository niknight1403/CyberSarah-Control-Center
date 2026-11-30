import { afterEach, describe, expect, it, vi } from "vitest";

import {
  MISSION_PHASES,
  MISSION_PLAN_PHASES,
  buildMissionPlan,
  missionInputConfidence,
  missionProgress,
  nextMissionPhase,
  validateMissionInput,
} from "../lib/mission-builder-logic";
import { advanceMission, createMission, getMission, listMissions } from "../server/mission-service";

// Service-Fail-Closed: Env robust stubben + unstubben, unabhängig von lokaler Env.
afterEach(() => {
  vi.unstubAllEnvs();
});

function withoutDb() {
  vi.stubEnv("DATABASE_URL", "");
}

describe("Mission Builder Logik (OS v5 Etappe 2)", () => {
  it("definiert Phasen in Reihenfolge und Plan-Phasen ohne done", () => {
    expect(MISSION_PHASES).toEqual(["governor", "strategy", "content", "revenue", "done"]);
    expect(MISSION_PLAN_PHASES).toEqual(["governor", "strategy", "content", "revenue"]);
  });

  it("baut einen 4-Phasen-Plan mit AgentKeys und Confidence in [0,1]", () => {
    const plan = buildMissionPlan({
      goal: "Launch eines Online-Kurses",
      audience: "Selbststaendige",
      offer: "Kurs",
      budgetCents: 50000,
    });
    expect(plan.goal).toBe("Launch eines Online-Kurses");
    expect(plan.phases.map((s) => s.phase)).toEqual([...MISSION_PLAN_PHASES]);
    expect(plan.phases.map((s) => s.agentKey)).toEqual([...MISSION_PLAN_PHASES]);
    for (const step of plan.phases) {
      expect(step.confidence).toBeGreaterThanOrEqual(0);
      expect(step.confidence).toBeLessThanOrEqual(1);
      expect(step.objective.length).toBeGreaterThan(0);
      expect(step.deliverable.length).toBeGreaterThan(0);
    }
    // Deterministisch: gleicher Input -> gleicher Plan.
    expect(
      buildMissionPlan({ goal: "Launch eines Online-Kurses", audience: "Selbststaendige" }),
    ).toEqual(buildMissionPlan({ goal: "Launch eines Online-Kurses", audience: "Selbststaendige" }));
  });

  it("confidence aus Input-Vollstaendigkeit bleibt in [0,1] und steigt mit Vollstaendigkeit", () => {
    const minimal = missionInputConfidence({ goal: "abcde" });
    const full = missionInputConfidence({
      goal: "Ein ausfuehrliches Missionsziel hier",
      audience: "Alle",
      offer: "Angebot",
      budgetCents: 1000,
    });
    expect(minimal).toBeGreaterThanOrEqual(0);
    expect(full).toBeLessThanOrEqual(1);
    expect(full).toBeGreaterThan(minimal);
  });

  it("nextMissionPhase folgt der Kette und endet bei done", () => {
    expect(nextMissionPhase("governor")).toBe("strategy");
    expect(nextMissionPhase("strategy")).toBe("content");
    expect(nextMissionPhase("content")).toBe("revenue");
    expect(nextMissionPhase("revenue")).toBe("done");
    expect(nextMissionPhase("done")).toBeNull();
    expect(nextMissionPhase("unbekannt")).toBeNull();
  });

  it("missionProgress mappt abgeschlossene Phasen auf 0..100", () => {
    expect(missionProgress(0)).toBe(0);
    expect(missionProgress(1)).toBe(25);
    expect(missionProgress(2)).toBe(50);
    expect(missionProgress(3)).toBe(75);
    expect(missionProgress(4)).toBe(100);
    expect(missionProgress(99)).toBe(100);
    expect(missionProgress(-3)).toBe(0);
    expect(missionProgress(Number.NaN)).toBe(0);
  });

  it("validateMissionInput prueft Goal-Laenge und Budget", () => {
    expect(validateMissionInput({ goal: "abc" }).ok).toBe(false);
    expect(validateMissionInput({ goal: "x".repeat(501) }).ok).toBe(false);
    expect(validateMissionInput({ goal: "Gueltiges Ziel", budgetCents: -1 }).ok).toBe(false);
    expect(validateMissionInput({ goal: "Gueltiges Ziel", budgetCents: 1.5 }).ok).toBe(false);
    expect(validateMissionInput({ goal: "Gueltiges Ziel" })).toEqual({ ok: true });
    expect(
      validateMissionInput({ goal: "Gueltiges Ziel", audience: "Alle", offer: "Kurs", budgetCents: 0 }),
    ).toEqual({ ok: true });
  });
});

describe("Mission Service Fail-Closed (ohne DATABASE_URL)", () => {
  it("createMission meldet PRECONDITION_FAILED", async () => {
    withoutDb();
    await expect(createMission({ goal: "Launch eines Online-Kurses" }, "test-open-id")).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });

  it("listMissions meldet PRECONDITION_FAILED", async () => {
    withoutDb();
    await expect(listMissions(10)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("getMission meldet PRECONDITION_FAILED", async () => {
    withoutDb();
    await expect(getMission(1)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("advanceMission meldet PRECONDITION_FAILED", async () => {
    withoutDb();
    await expect(advanceMission(1, "test-open-id")).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });
});
