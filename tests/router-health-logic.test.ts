/**
 * Router Health (Sprint 23): reine Logik + Service ohne Keys/LLM-Calls.
 */
import { describe, expect, it } from "vitest";

import {
  buildRouterHealthReport,
  selectFailoverProvider,
  validateRouterHealthInput,
} from "../lib/router-health-logic";
import { getRouterHealthReport, runFailoverCheck } from "../server/router-health-service";

const providers = [
  { key: "ollama", configured: true, healthStatus: "ok" },
  { key: "groq", configured: true, healthStatus: "down" },
  { key: "cerebras", configured: false, healthStatus: "unconfigured" },
];

describe("buildRouterHealthReport", () => {
  it("meldet ready und order nur mit ready Providern", () => {
    const report = buildRouterHealthReport({ providers, preferredOrder: ["ollama", "groq"] });
    expect(report.ready).toBe(true);
    expect(report.order).toEqual(["ollama"]);
    expect(report.failedOver).toBe(false);
    expect(report.healthByProvider.cerebras).toBe("not-configured");
  });

  it("meldet failedOver, wenn bevorzugter Provider nicht ready ist", () => {
    const report = buildRouterHealthReport({ providers, preferredOrder: ["groq", "ollama"] });
    expect(report.ready).toBe(true);
    expect(report.failedOver).toBe(true);
    expect(report.order).toEqual(["ollama"]);
  });

  it("meldet not-configured ohne konfigurierte Provider (Fail-Closed)", () => {
    const report = buildRouterHealthReport({
      providers: [{ key: "groq", configured: false, healthStatus: "unconfigured" }],
    });
    expect(report.ready).toBe(false);
    expect(report.order).toEqual([]);
    expect(report.healthByProvider.groq).toBe("not-configured");
  });
});

describe("selectFailoverProvider / validateRouterHealthInput", () => {
  it("waehlt naechsten ready Provider ausser current", () => {
    expect(selectFailoverProvider(providers, "groq", ["groq", "ollama"])).toBe("ollama");
    expect(selectFailoverProvider(providers, "ollama", ["ollama"])).toBeNull();
  });

  it("validiert Inputs ehrlich", () => {
    expect(validateRouterHealthInput({ providers }).ok).toBe(true);
    expect(validateRouterHealthInput({ providers: [] }).ok).toBe(true);
    expect(validateRouterHealthInput({ providers: [{ key: "", configured: true }] }).ok).toBe(false);
    expect(validateRouterHealthInput({} as never).ok).toBe(false);
  });
});

describe("Service ohne Keys/LLM", () => {
  it("gibt Report und Failover-Plan je TaskType zurueck (keine Keys)", () => {
    const report = getRouterHealthReport();
    expect(Array.isArray(report.providers)).toBe(true);
    expect(JSON.stringify(report)).not.toContain("sk-");
    const check = runFailoverCheck();
    expect(check.plans.map((p) => p.taskType)).toEqual(["chat", "code", "reasoning", "ui"]);
  });
});

