import { afterEach, describe, expect, it, vi } from "vitest";

import {
  APPROVAL_KINDS,
  APPROVAL_STATUSES,
  approvalAgeDays,
  buildApprovalQueue,
  canDecide,
  isApprovalKind,
  isApprovalStatus,
  summarizeApprovalQueue,
  validateApprovalDecision,
} from "../lib/human-approval-logic";
import { decideApproval, getApprovalSummary, listApprovalQueue } from "../server/human-approval-service";

describe("Human Approval Logik (OS v5 Etappe 4)", () => {
  it("kennt die 5 Kinds und 4 Status", () => {
    expect(APPROVAL_KINDS).toEqual(["publishing", "budget", "content", "mission", "other"]);
    expect(APPROVAL_STATUSES).toEqual(["pending", "approved", "rejected", "expired"]);
    expect(isApprovalKind("publishing")).toBe(true);
    expect(isApprovalKind("trading")).toBe(false);
    expect(isApprovalStatus("pending")).toBe(true);
    expect(isApprovalStatus("unknown")).toBe(false);
  });

  it("nur pending ist entscheidbar (expired nicht)", () => {
    expect(canDecide("pending")).toBe(true);
    expect(canDecide("approved")).toBe(false);
    expect(canDecide("rejected")).toBe(false);
    expect(canDecide("expired")).toBe(false);
    expect(canDecide("unknown")).toBe(false);
  });

  it("buildApprovalQueue zaehlt Counts + byKind und trennt pending/decided", () => {
    const queue = buildApprovalQueue([
      { kind: "publishing", status: "pending" },
      { kind: "publishing", status: "approved" },
      { kind: "budget", status: "pending" },
      { kind: "budget", status: "rejected" },
      { kind: "mission", status: "expired" },
    ]);
    expect(queue.pending).toHaveLength(2);
    expect(queue.decided).toHaveLength(3);
    expect(queue.counts).toMatchObject({ pending: 2, rejected: 1, expired: 1 });
    expect(queue.byKind).toMatchObject({ publishing: 2, budget: 2, mission: 1, content: 0, other: 0 });
  });

  it("summarizeApprovalQueue liefert pendingByKind + oldestPendingAt", () => {
    const summary = summarizeApprovalQueue([
      { kind: "publishing", status: "pending", createdAt: "2026-01-03T00:00:00.000Z" },
      { kind: "publishing", status: "pending", createdAt: "2026-01-01T00:00:00.000Z" },
      { kind: "budget", status: "approved", createdAt: "2026-01-02T00:00:00.000Z" },
    ]);
    expect(summary.totalPending).toBe(2);
    expect(summary.totalDecided).toBe(1);
    expect(summary.pendingByKind.publishing).toBe(2);
    expect(summary.oldestPendingAt?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });

  it("approvalAgeDays + validateApprovalDecision", () => {
    expect(approvalAgeDays("2026-01-01T00:00:00.000Z", new Date("2026-01-11T00:00:00.000Z"))).toBeCloseTo(10);
    expect(approvalAgeDays(null)).toBeNull();
    expect(validateApprovalDecision(1, "approved")).toMatchObject({ ok: true });
    expect(validateApprovalDecision(0, "approved")).toMatchObject({ ok: false });
    expect(validateApprovalDecision(1, "pending")).toMatchObject({ ok: false });
    expect(validateApprovalDecision(1, "expired")).toMatchObject({ ok: false });
  });
});

describe("Human Approval Service Fail-Closed", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("ohne DB -> PRECONDITION_FAILED", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(listApprovalQueue(50)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(getApprovalSummary()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(decideApproval({ id: 1, decision: "approved" })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });
});
