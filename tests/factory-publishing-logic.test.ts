import { afterEach, describe, expect, it, vi } from "vitest";
import { buildPublishingOps, prioritizePublishingQueue, validatePublishingOpsInput } from "../lib/factory-publishing-logic";
import { getPublishingOps } from "../server/factory-publishing-service";
afterEach(() => vi.unstubAllEnvs());
const NOW = new Date("2026-01-15T12:00:00Z");
describe("Factory Publishing (Sprint 18)", () => {
  it("zaehlt pending/approved/rejected und Queue-Alter", () => {
    const ops = buildPublishingOps({
      approvals: [
        { id: 1, kind: "publishing", status: "pending", createdAt: "2026-01-05" },
        { id: 2, kind: "budget", status: "approved", decidedAt: "2026-01-15T08:00:00Z" },
        { id: 3, kind: "budget", status: "rejected", decidedAt: "2026-01-15T09:00:00Z" },
      ],
      drafts: [{ id: 1, status: "pending" }], jobs: [{ id: 1, status: "geplant" }],
    }, NOW);
    expect(ops).toEqual({ pendingPosts: 3, approvedToday: 1, rejectedToday: 1, queueAgeDays: 10, blocked: true });
  });
  it("blocked=false bei junger Queue, validate lehnt Nicht-Arrays ab", () => {
    expect(buildPublishingOps({ approvals: [{ status: "pending", createdAt: "2026-01-15" }], drafts: [], jobs: [] }, NOW).blocked).toBe(false);
    expect(validatePublishingOpsInput({ approvals: [], drafts: [], jobs: [] })).toEqual({ ok: true });
    expect(validatePublishingOpsInput({} as never).ok).toBe(false);
  });
  it("prioritize sortiert nach Alter+Kind, kein Auto-Approve", () => {
    const q = prioritizePublishingQueue([
      { id: 1, kind: "content", status: "pending", createdAt: "2026-01-14" },
      { id: 2, kind: "publishing", status: "pending", createdAt: "2026-01-10" },
    ], NOW);
    expect(q[0].id).toBe(2); expect(q.every((a) => a.status === "pending")).toBe(true);
  });
  it("ohne DB PRECONDITION_FAILED", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(getPublishingOps()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});