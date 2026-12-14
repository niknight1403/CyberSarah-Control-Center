import { afterEach, describe, expect, it, vi } from "vitest";
import { MISSION_TEMPLATES, buildMissionFromTemplate, progressMissionPhase, validateTemplateInput } from "../lib/mission-templates-logic";
import { nextMissionPhase } from "../lib/mission-builder-logic";
import { listMissionProgress } from "../server/mission-templates-service";
afterEach(() => vi.unstubAllEnvs());
describe("Mission Templates (Sprint 16)", () => {
  it("hat 4 Templates mit allen Feldern", () => {
    expect(Object.keys(MISSION_TEMPLATES)).toEqual(expect.arrayContaining(["growth", "content", "revenue", "launch"]));
    for (const t of Object.values(MISSION_TEMPLATES)) {
      expect(t.label.length).toBeGreaterThan(0); expect(t.goalTemplate.length).toBeGreaterThan(0);
      expect(t.audience.length).toBeGreaterThan(0); expect(t.offer.length).toBeGreaterThan(0);
      expect(t.phases.length).toBeGreaterThan(0); expect(t.confidence).toBeGreaterThanOrEqual(0); expect(t.confidence).toBeLessThanOrEqual(1);
    }
  });
  it("buildMissionFromTemplate nutzt Template und Overrides", () => {
    const b = buildMissionFromTemplate("growth", { goal: "Eigenes Ziel lange genug" });
    expect(b.goal).toBe("Eigenes Ziel lange genug"); expect(b.templateKey).toBe("growth"); expect(b.plan.phases).toHaveLength(4);
    expect(buildMissionFromTemplate("launch").audience).toBe(MISSION_TEMPLATES.launch.audience);
  });
  it("progressMissionPhase identisch zu nextMissionPhase", () => {
    for (const p of ["governor", "strategy", "content", "revenue", "done", "unknown"]) expect(progressMissionPhase(p)).toEqual(nextMissionPhase(p));
  });
  it("validateTemplateInput lehnt unbekannt/kurz ab", () => {
    expect(validateTemplateInput({ templateKey: "nope" }).ok).toBe(false);
    expect(validateTemplateInput({ templateKey: "growth", goal: "abc" }).ok).toBe(false);
    expect(validateTemplateInput({ templateKey: "growth" }).ok).toBe(true);
  });
  it("listMissionProgress ohne DB PRECONDITION_FAILED", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(listMissionProgress()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});