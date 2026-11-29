import { afterEach, describe, expect, it, vi } from "vitest";
import { approvalSlaHours, budgetGuard, buildSlaReport, isApprovalOverdue } from "../lib/approval-sla-logic";
import { getBudgetGuard, getSlaReport, listOverdueApprovals } from "../server/approval-sla-service";

describe("Approval SLA Logik", () => {
  it("SLA-Stunden je Kind", () => {
    expect(approvalSlaHours("publishing")).toBe(24); expect(approvalSlaHours("budget")).toBe(48);
    expect(approvalSlaHours("content")).toBe(72); expect(approvalSlaHours(null)).toBe(72);
  });
  it("isApprovalOverdue nur pending + Alter > SLA", () => {
    const now = new Date("2026-01-10T00:00:00.000Z");
    expect(isApprovalOverdue({ kind: "publishing", status: "pending", createdAt: "2026-01-08T00:00:00.000Z" }, now)).toBe(true);
    expect(isApprovalOverdue({ kind: "publishing", status: "pending", createdAt: "2026-01-09T12:00:00.000Z" }, now)).toBe(false);
    expect(isApprovalOverdue({ kind: "publishing", status: "approved", createdAt: "2026-01-01T00:00:00.000Z" }, now)).toBe(false);
  });
  it("buildSlaReport + budgetGuard ohne erfundene Budgets", () => {
    const now = new Date("2026-01-10T00:00:00.000Z");
    const r = buildSlaReport([
      { kind: "publishing", status: "pending", createdAt: "2026-01-01T00:00:00.000Z" },
      { kind: "budget", status: "pending", createdAt: "2026-01-09T00:00:00.000Z" },
      { kind: "content", status: "approved", createdAt: "2026-01-01T00:00:00.000Z" },
    ], now);
    expect(r.pending).toBe(2); expect(r.overdue).toBe(1); expect(r.overdueByKind.publishing).toBe(1);
    expect(r.oldestAgeDays).toBeGreaterThanOrEqual(9);
    expect(budgetGuard({ amountCents: 1000, pendingBudgetCents: 2000, limitCents: 5000 })).toMatchObject({ allowed: true, remainingCents: 2000 });
    expect(budgetGuard({ amountCents: 4000, pendingBudgetCents: 2000, limitCents: 5000 }).allowed).toBe(false);
    expect(budgetGuard({ amountCents: 0, pendingBudgetCents: 0, limitCents: 5000 }).allowed).toBe(false);
    expect(budgetGuard({ amountCents: 100, pendingBudgetCents: 0 }).remainingCents).toBe(99900);
  });
});

describe("Approval SLA Service Fail-Closed", () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  it("ohne DB -> PRECONDITION_FAILED", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(getSlaReport()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(listOverdueApprovals(5)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(getBudgetGuard(100)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});
