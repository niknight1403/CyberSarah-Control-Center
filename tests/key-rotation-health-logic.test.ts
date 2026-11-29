import { describe, expect, it } from "vitest";
import { buildKeyHealthReport, selectRotationCandidate, validateKeyHealthInput } from "../lib/key-rotation-health-logic";
import { getKeyHealthReport, runRotationCheck } from "../server/key-rotation-health-service";
const providers = [
  { key: "ollama", configured: true, healthStatus: "ok" },
  { key: "groq", configured: true, healthStatus: "down" },
  { key: "openrouter", configured: true, healthStatus: "exhausted", envVar: "OPENROUTER_API_KEY" },
  { key: "cerebras", configured: false, healthStatus: "unconfigured", envVar: "CEREBRAS_API_KEY" },
];
describe("buildKeyHealthReport", () => {
  it("kategorisiert healthy/degraded/exhausted/missing", () => {
    const r = buildKeyHealthReport({ providers });
    expect(r.healthy).toContain("ollama"); expect(r.degraded).toContain("groq");
    expect(r.exhausted).toContain("openrouter"); expect(r.missing).toContain("cerebras");
  });
  it("markiert rotationDue ueber keyAgeDays", () => {
    const r = buildKeyHealthReport({ providers: [{ key: "groq", configured: true, healthStatus: "ok", keyAgeDays: 120 }], rotationDueDays: 90 });
    expect(r.rotationDue).toEqual(["groq"]); expect(r.healthy).toEqual(["groq"]);
  });
  it("Fail-Closed bei ungueltigem Input", () => {
    expect(buildKeyHealthReport({ providers: [] })).toEqual({ healthy: [], degraded: [], exhausted: [], missing: [], rotationDue: [] });
  });
});
describe("validate / selectRotationCandidate", () => {
  it("validiert ehrlich", () => {
    expect(validateKeyHealthInput({ providers }).ok).toBe(true);
    expect(validateKeyHealthInput({ providers: [{ key: "", configured: true }] }).ok).toBe(false);
    expect(validateKeyHealthInput({} as never).ok).toBe(false);
  });
  it("waehlt naechsten exhausted/missing Kandidat mit EnvVar", () => {
    expect(selectRotationCandidate(providers)?.key).toBe("openrouter");
    expect(selectRotationCandidate([{ key: "ollama", configured: true, healthStatus: "ok" }])).toBeNull();
  });
});
describe("Service ohne Keys/LLM", () => {
  it("gibt Report + Plan zurueck, fuehrt keine Rotation aus", () => {
    const r = getKeyHealthReport();
    expect(Array.isArray(r.providers)).toBe(true);
    expect(JSON.stringify(r)).not.toContain("sk-");
    const plan = runRotationCheck();
    expect(plan.executed).toBe(false); expect(Array.isArray(plan.candidates)).toBe(true);
  });
});
