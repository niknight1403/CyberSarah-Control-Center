/**
 * Risk Audit (Sprint 22): reine Logik + Fail-Closed des Service.
 * Ohne DATABASE_URL muss der Service ehrlich PRECONDITION_FAILED melden.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildRiskAudit, summarizeDrill, validateDrillReason } from "../lib/risk-audit-logic";
import { getRiskAudit, runKillSwitchDrill } from "../server/risk-audit-service";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("buildRiskAudit", () => {
  it("zaehlt Engagements, Disengagements und Approvals", () => {
    const report = buildRiskAudit({
      events: [
        { eventType: "kill_switch_engaged", agentKey: "risk", actorOpenId: "a", createdAt: "2026-01-01T00:00:00Z" },
        { eventType: "kill_switch_disengaged", agentKey: "risk", actorOpenId: "a", createdAt: "2026-01-01T00:01:00Z" },
        { eventType: "approval_approved", agentKey: "governor", actorOpenId: "b", createdAt: "2026-01-01T00:02:00Z" },
        { eventType: "approval_rejected", agentKey: "governor", actorOpenId: "b", createdAt: "2026-01-01T00:03:00Z" },
      ],
      approvals: [{ status: "approved" }, { status: "pending" }],
      agents: [
        { key: "risk", status: "idle" },
        { key: "growth", status: "blocked" },
      ],
    });
    expect(report.killSwitchEngagements).toBe(1);
    expect(report.disengagements).toBe(1);
    expect(report.approvedCount).toBe(2);
    expect(report.rejectedCount).toBe(1);
    expect(report.blockedAgents).toEqual(["growth"]);
    expect(report.auditTrail).toHaveLength(4);
  });

  it("gibt leeren Report bei leeren Inputs (keine erfundenen Zahlen)", () => {
    const report = buildRiskAudit({ events: [], approvals: [], agents: [] });
    expect(report.killSwitchEngagements).toBe(0);
    expect(report.approvedCount).toBe(0);
    expect(report.blockedAgents).toEqual([]);
    expect(report.auditTrail).toEqual([]);
  });
});

describe("validateDrillReason / summarizeDrill", () => {
  it("lehnt zu kurze Reasons ab (min 3) und akzeptiert gueltige", () => {
    expect(validateDrillReason("ab").ok).toBe(false);
    expect(validateDrillReason("  ").ok).toBe(false);
    expect(validateDrillReason("Drill Test").ok).toBe(true);
  });

  it("summarizes Drill-Faelligkeit: ohne Drill 14 Tage, sonst Rest", () => {
    expect(summarizeDrill({ performed: false })).toEqual({
      performed: false,
      lastDrillAt: null,
      nextDrillDueDays: 14,
    });
    const done = summarizeDrill({
      performed: true,
      lastDrillAt: "2026-01-01T00:00:00Z",
      now: "2026-01-05T00:00:00Z",
    });
    expect(done.performed).toBe(true);
    expect(done.nextDrillDueDays).toBe(10);
  });
});

describe("Service Fail-Closed ohne DB", () => {
  it("meldet audit/drill als PRECONDITION_FAILED", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(getRiskAudit()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(runKillSwitchDrill({ reason: "Drill Test" })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });
});

