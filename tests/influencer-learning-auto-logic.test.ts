import { describe, expect, it } from "vitest";
import {
  buildLearningAutoPlan, summarizeLearningAuto, validateLearningInput,
} from "../lib/influencer-learning-auto-logic";

const evolutions = [{
  personaId: "sarah", observations: 12, score: 80,
  nextExperiments: [
    { dimension: "platform" as const, value: "tiktok", reason: "hohe Klicks" },
    { dimension: "pillar" as const, value: "ki-tools", reason: "gute Saves" },
    { dimension: "platform" as const, value: "tiktok", reason: "Duplikat" },
  ],
}];

describe("influencer learning auto (Sprint 28)", () => {
  it("plant nur interne Experimente ohne externe Aktionen", () => {
    const plan = buildLearningAutoPlan({ evolutions });
    expect(plan.ready).toBe(true);
    expect(plan.experiments).toHaveLength(2); // Duplikat wird entfernt
    expect(plan.experiments.some((e) => "publish" in e)).toBe(false);
  });
  it("überspringt bereits ausstehende Experimente", () => {
    const pending = [{ personaId: "sarah", dimension: "platform" as const, value: "tiktok", reason: "x" }];
    expect(buildLearningAutoPlan({ evolutions, pendingExperiments: pending }).experiments).toHaveLength(1);
  });
  it("validiert Experimente streng", () => {
    expect(validateLearningInput({ personaId: "", dimension: "platform", value: "x", reason: "y" }).valid).toBe(false);
    expect(validateLearningInput({ personaId: "a", dimension: "kanal" as never, value: "x", reason: "y" }).valid).toBe(false);
  });
  it("summiert Personas und Observationen", () => {
    const s = summarizeLearningAuto({ evolutions, applied: 2 });
    expect(s).toEqual({ personas: 1, totalObservations: 12, appliedExperiments: 2 });
  });
});
