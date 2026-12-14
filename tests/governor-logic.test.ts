import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GOVERNOR_AGENT_KEYS,
  GOVERNOR_AGENT_STATUSES,
  GOVERNOR_AGENTS,
  applyTransition,
  buildGovernorState,
  buildInitialGovernorState,
  canTransition,
  clampConfidence,
  isGovernorAgentKey,
  listGovernorAgentsInOrder,
  summarizeGovernorState,
  validateConfidence,
} from "../lib/governor-logic";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";

const ctx = (role: "admin" | "user" | null): TrpcContext =>
  ({
    user: role ? { role, openId: "test-open-id" } as NonNullable<TrpcContext["user"]> : null,
    req: { headers: {} } as TrpcContext["req"],
    res: { locals: {} } as TrpcContext["res"],
  }) as TrpcContext;

describe("Governor-Agenten (OS v5 Etappe 1)", () => {
  it("definiert exakt die 7 Agenten in Ausfuehrungsreihenfolge", () => {
    expect(GOVERNOR_AGENT_KEYS).toEqual([
      "governor",
      "strategy",
      "content",
      "revenue",
      "analytics",
      "evolution",
      "risk",
    ]);
    expect(GOVERNOR_AGENTS.map((agent) => agent.key)).toEqual([...GOVERNOR_AGENT_KEYS]);
    expect(listGovernorAgentsInOrder().map((agent) => agent.order)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(GOVERNOR_AGENT_STATUSES).toEqual(["idle", "active", "paused", "blocked", "completed"]);
    expect(isGovernorAgentKey("risk")).toBe(true);
    expect(isGovernorAgentKey("trading")).toBe(false);
    expect(isGovernorAgentKey("")).toBe(false);
  });

  it("startet alle Agenten idle mit Confidence 0", () => {
    const state = buildInitialGovernorState();
    for (const key of GOVERNOR_AGENT_KEYS) {
      expect(state[key]).toEqual({ key, status: "idle", confidence: 0 });
    }
    const summary = summarizeGovernorState(state);
    expect(summary).toMatchObject({ total: 7, activeCount: 0, blocked: [], ready: false, averageConfidence: 0 });
  });

  it("begrenzt Confidence-Werte auf [0, 1]", () => {
    expect(clampConfidence(0.5)).toBe(0.5);
    expect(clampConfidence(-2)).toBe(0);
    expect(clampConfidence(3)).toBe(1);
    expect(clampConfidence(Number.NaN)).toBe(0);
    expect(clampConfidence(Number.POSITIVE_INFINITY)).toBe(0);
    expect(validateConfidence(0.25)).toBe(true);
    expect(validateConfidence(1)).toBe(true);
    expect(validateConfidence(-0.1)).toBe(false);
    expect(validateConfidence(1.1)).toBe(false);
  });

  it("erlaubt die vorgesehenen Zustaendeuebergaenge", () => {
    expect(canTransition("idle", "active")).toBe(true);
    expect(canTransition("idle", "paused")).toBe(true);
    expect(canTransition("active", "paused")).toBe(true);
    expect(canTransition("active", "blocked")).toBe(true);
    expect(canTransition("active", "completed")).toBe(true);
    expect(canTransition("active", "idle")).toBe(true);
    expect(canTransition("paused", "active")).toBe(true);
    expect(canTransition("paused", "idle")).toBe(true);
    expect(canTransition("blocked", "paused")).toBe(true);
    expect(canTransition("blocked", "idle")).toBe(true);
    expect(canTransition("completed", "idle")).toBe(true);
    expect(canTransition("active", "active")).toBe(true);
  });

  it("verbietet illegale Uebergaenge (blocked/completed -> active, idle -> completed)", () => {
    expect(canTransition("blocked", "active")).toBe(false);
    expect(canTransition("blocked", "completed")).toBe(false);
    expect(canTransition("completed", "active")).toBe(false);
    expect(canTransition("completed", "paused")).toBe(false);
    expect(canTransition("completed", "blocked")).toBe(false);
    expect(canTransition("idle", "completed")).toBe(false);
    expect(canTransition("idle", "blocked")).toBe(false);
    expect(canTransition("paused", "completed")).toBe(false);
    expect(canTransition("paused", "blocked")).toBe(false);
  });

  it("wendet Uebergaenge immutabel nur auf den Ziel-Agenten an", () => {
    const initial = buildInitialGovernorState();
    const first = applyTransition(initial, "strategy", "active", 0.8);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.agent).toEqual({ key: "strategy", status: "active", confidence: 0.8 });
    expect(first.state.strategy.status).toBe("active");
    expect(first.state.governor.status).toBe("idle");
    expect(initial.strategy.status).toBe("idle");
    expect(initial.strategy.confidence).toBe(0);

    const second = applyTransition(first.state, "strategy", "paused");
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.agent.confidence).toBe(0.8);

    const blocked = applyTransition(first.state, "strategy", "blocked");
    expect(blocked.ok).toBe(true);
    if (!blocked.ok) return;
    const revive = applyTransition(blocked.state, "strategy", "active");
    expect(revive.ok).toBe(false);
    if (!revive.ok) expect(revive.error).toMatch(/blocked -> active/);

    const unknown = applyTransition(initial, "trading", "active");
    expect(unknown.ok).toBe(false);
  });

  it("baut Zustande aus DB-Zeilen und ignoriert unbekannte Keys", () => {
    const state = buildGovernorState([
      { key: "revenue", status: "active", confidence: 0.6 },
      { key: "trading", status: "active", confidence: 1 },
      { key: "risk", status: "unbekannt", confidence: 5 },
    ]);
    expect(state.revenue).toEqual({ key: "revenue", status: "active", confidence: 0.6 });
    expect(state.risk).toEqual({ key: "risk", status: "idle", confidence: 1 });
    expect(state.governor.status).toBe("idle");
  });

  it("fasst den Governor-Stand mit Blockaden und Confidence zusammen", () => {
    const state = buildGovernorState([
      { key: "governor", status: "active", confidence: 0.9 },
      { key: "strategy", status: "active", confidence: 0.7 },
      { key: "risk", status: "blocked", confidence: 0.2 },
      { key: "content", status: "completed", confidence: 1 },
    ]);
    const summary = summarizeGovernorState(state);
    expect(summary.total).toBe(7);
    expect(summary.activeCount).toBe(2);
    expect(summary.completedCount).toBe(1);
    expect(summary.blocked).toEqual(["risk"]);
    expect(summary.ready).toBe(false);
    expect(summary.averageConfidence).toBeCloseTo((0.9 + 0.7 + 0.2 + 1) / 7, 5);
  });
});

describe("Governor-Router (OS v5 Etappe 1)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("registriert overview/agents/events/transition im appRouter", () => {
    const caller = appRouter.createCaller(ctx("admin"));
    expect(caller.governor.overview).toBeTypeOf("function");
    expect(caller.governor.agents).toBeTypeOf("function");
    expect(caller.governor.events).toBeTypeOf("function");
    expect(caller.governor.transition).toBeTypeOf("function");
  });

  it("verwehrt anonymen und nicht-admin-Zugriff", async () => {
    await expect(appRouter.createCaller(ctx(null)).governor.overview()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(appRouter.createCaller(ctx("user")).governor.agents()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      appRouter.createCaller(ctx("user")).governor.transition({ agentKey: "strategy", to: "active" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(appRouter.createCaller(ctx(null)).governor.events({ limit: 10 })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("meldet ohne Datenbank ehrlich PRECONDITION_FAILED statt erfundener Zustaende", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(appRouter.createCaller(ctx("admin")).governor.overview()).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    await expect(appRouter.createCaller(ctx("admin")).governor.agents()).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    await expect(
      appRouter.createCaller(ctx("admin")).governor.transition({ agentKey: "strategy", to: "active", confidence: 0.5 }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});

