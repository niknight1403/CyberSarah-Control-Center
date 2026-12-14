import { afterEach, describe, expect, it, vi } from "vitest";

import { buildGovernorState } from "../lib/governor-logic";
import {
  blockAllActionsWhenEngaged,
  buildKillSwitchState,
  isKillSwitchActive,
  planKillSwitchDisengage,
  planKillSwitchEngage,
  shouldBlockActions,
  summarizeRisk,
  summarizeWatchdog,
  validateKillSwitchReason,
} from "../lib/risk-kill-switch-logic";
import { getKillSwitchStatus } from "../server/risk-service";

describe("Risk Kill-Switch Logik (OS v5 Etappe 4)", () => {
  it("isKillSwitchActive: nur blocked ist aktiv", () => {
    expect(isKillSwitchActive(buildGovernorState([{ key: "risk", status: "blocked" }]))).toBe(true);
    expect(isKillSwitchActive(buildGovernorState([{ key: "risk", status: "idle" }]))).toBe(false);
    expect(isKillSwitchActive(buildGovernorState([{ key: "risk", status: "active" }]))).toBe(false);
    expect(isKillSwitchActive(buildGovernorState([{ key: "risk", status: "paused" }]))).toBe(false);
    expect(isKillSwitchActive(buildGovernorState([{ key: "risk", status: "completed" }]))).toBe(false);
  });

  it("shouldBlockActions / blockAllActionsWhenEngaged blockieren nur bei aktivem Switch", () => {
    const active = buildKillSwitchState("blocked", {
      eventType: "kill_switch_engaged",
      actorOpenId: "admin-1",
      payload: { reason: "Notfall" },
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    expect(active.active).toBe(true);
    expect(active.engagedBy).toBe("admin-1");
    expect(active.reason).toBe("Notfall");
    expect(shouldBlockActions(active)).toBe(true);
    expect(blockAllActionsWhenEngaged(active)).toBe(true);
    const inactive = buildKillSwitchState("idle", null);
    expect(shouldBlockActions(inactive)).toBe(false);
    expect(blockAllActionsWhenEngaged(inactive)).toBe(false);
  });

  it("planEngage: risk->blocked, active->paused, completed->idle, blocked bleibt", () => {
    const state = buildGovernorState([
      { key: "risk", status: "active" },
      { key: "strategy", status: "active" },
      { key: "content", status: "idle" },
      { key: "revenue", status: "paused" },
      { key: "analytics", status: "completed" },
      { key: "evolution", status: "blocked" },
      { key: "governor", status: "active" },
    ]);
    const plan = planKillSwitchEngage(state);
    expect(plan).toContainEqual({ agentKey: "risk", to: "blocked" });
    expect(plan).toContainEqual({ agentKey: "strategy", to: "paused" });
    expect(plan).toContainEqual({ agentKey: "content", to: "paused" });
    expect(plan).toContainEqual({ agentKey: "analytics", to: "idle" });
    expect(plan).toContainEqual({ agentKey: "governor", to: "paused" });
    // paused -> paused ist No-Op, blocked bleibt unveraendert
    expect(plan.some((p) => p.agentKey === "revenue")).toBe(false);
    expect(plan.some((p) => p.agentKey === "evolution")).toBe(false);
    // Bereits blocked Risk wird nicht erneut geplant
    const already = buildGovernorState([{ key: "risk", status: "blocked" }]);
    expect(planKillSwitchEngage(already).some((p) => p.agentKey === "risk")).toBe(false);
  });

  it("planDisengage: risk->idle, paused->idle", () => {
    const state = buildGovernorState([
      { key: "risk", status: "blocked" },
      { key: "strategy", status: "paused" },
      { key: "content", status: "active" },
      { key: "revenue", status: "paused" },
    ]);
    const plan = planKillSwitchDisengage(state);
    expect(plan).toContainEqual({ agentKey: "risk", to: "idle" });
    expect(plan).toContainEqual({ agentKey: "strategy", to: "idle" });
    expect(plan).toContainEqual({ agentKey: "revenue", to: "idle" });
    expect(plan.some((p) => p.agentKey === "content")).toBe(false);
  });

  it("validateReason: min 3 Zeichen", () => {
    expect(validateKillSwitchReason("ab")).toMatchObject({ ok: false });
    expect(validateKillSwitchReason("")).toMatchObject({ ok: false });
    expect(validateKillSwitchReason("Notfall im System")).toMatchObject({ ok: true });
  });

  it("summarizeRisk + summarizeWatchdog", () => {
    const state = buildGovernorState([
      { key: "risk", status: "blocked" },
      { key: "strategy", status: "paused" },
      { key: "governor", status: "active" },
    ]);
    const summary = summarizeRisk(state);
    expect(summary.killSwitchActive).toBe(true);
    expect(summary.blockedAgents).toEqual(["risk"]);
    expect(summary.pausedAgents).toEqual(["strategy"]);
    expect(summary.activeAgents).toEqual(["governor"]);
    expect(summary.ready).toBe(false);
    expect(summarizeWatchdog([
      { status: "detected", severity: "critical" },
      { status: "acknowledged", severity: "critical" },
      { status: "remedied", severity: "medium" },
    ])).toEqual({ total: 3, open: 2, critical: 2 });
  });
});

describe("Risk Service Fail-Closed", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("getKillSwitchStatus ohne DB -> PRECONDITION_FAILED (stubEnv)", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(getKillSwitchStatus()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});
