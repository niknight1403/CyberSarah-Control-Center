import { describe, expect, it } from "vitest";
import {
  buildFailoverOrder,
  detectFreeRouterConfigured,
  FREE_ROUTER_PROVIDERS,
  isFreeRouterProvider,
  summarizeHunter,
  validateHunterEnv,
} from "../lib/free-router-hunter-logic";
import { getHunterStatus } from "../server/free-router-hunter-service";

const stubEnv = { GROQ_API_KEY: "test-key", CEREBRAS_API_KEY: "test-key" };

describe("Free Router Hunter — Logik", () => {
  it("kennt genau 4 Free-Provider in Failover-Reihenfolge", () => {
    expect(FREE_ROUTER_PROVIDERS.map((p) => p.key)).toEqual(["ollama", "groq", "cerebras", "openrouter"]);
    expect(isFreeRouterProvider("cerebras")).toBe(true);
    expect(isFreeRouterProvider("openai")).toBe(false);
  });

  it("detectFreeRouterConfigured erkennt Keys und bleibt testbar", () => {
    const detected = detectFreeRouterConfigured(stubEnv);
    expect(detected.find((d) => d.key === "ollama")?.configured).toBe(true);
    expect(detected.find((d) => d.key === "groq")?.configured).toBe(true);
    expect(detected.find((d) => d.key === "cerebras")?.configured).toBe(true);
    expect(detected.find((d) => d.key === "openrouter")?.configured).toBe(false);
    expect(JSON.stringify(detected)).not.toContain("test-key");
  });

  it("buildFailoverOrder folgt ollama -> groq -> cerebras -> openrouter", () => {
    expect(buildFailoverOrder({ configured: ["openrouter", "cerebras", "groq", "ollama"] }))
      .toEqual(["ollama", "groq", "cerebras", "openrouter"]);
    expect(buildFailoverOrder({ configured: ["groq"] })).toEqual(["groq"]);
    expect(buildFailoverOrder({ configured: [] })).toEqual([]);
  });

  it("summarizeHunter und validateHunterEnv melden fehlende Keys ehrlich", () => {
    const summary = summarizeHunter(detectFreeRouterConfigured(stubEnv));
    expect(summary.total).toBe(4);
    expect(summary.ready).toBe(true);
    expect(summary.missingKeys).toEqual(["AI_OPENROUTER_API_KEY"]);
    expect(validateHunterEnv({})).toEqual({ ok: false, missing: ["AI_GROQ_API_KEY", "CEREBRAS_API_KEY", "AI_OPENROUTER_API_KEY"] });
  });

  it("Service ohne Keys wirft nicht (not-configured-Status mit stubEnv)", () => {
    const status = getHunterStatus(stubEnv);
    expect(status.providers).toHaveLength(4);
    expect(status.order).toContain("groq");
    expect(status.summary.ready).toBe(true);
    expect(JSON.stringify(status)).not.toContain("test-key");
    expect(() => getHunterStatus({})).not.toThrow();
    expect(getHunterStatus({}).summary.ready).toBe(false);
  });
});

