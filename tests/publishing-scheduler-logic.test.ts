import { afterEach, describe, expect, it, vi } from "vitest";
import { approvalScheduledFor } from "../lib/publishing-scheduler-logic";
import { classifySchedule, getSchedule, listDueJobs } from "../server/publishing-scheduler-service";
const now = new Date("2026-01-10T00:00:00.000Z");
describe("Publishing Scheduler", () => {
  it("approvalScheduledFor aus payload + Feld", () => {
    expect(approvalScheduledFor({ id: 1, payload: { scheduledFor: "2026-01-09T00:00:00Z" } })).toBe("2026-01-09T00:00:00.000Z");
    expect(approvalScheduledFor({ id: 2, payload: {} })).toBeNull();
  });
  it("due nur approved+faellig, pending nie due", () => {
    const r = classifySchedule([
      { id: 1, kind: "publishing", status: "approved", payload: { scheduledFor: "2026-01-09T00:00:00Z" } },
      { id: 2, kind: "publishing", status: "pending", payload: { scheduledFor: "2026-01-09T00:00:00Z" } },
      { id: 3, kind: "publishing", status: "approved", payload: { scheduledFor: "2026-01-11T00:00:00Z" } },
      { id: 4, kind: "publishing", status: "approved", payload: {} }], now);
    expect(r.due.map((x) => x.id)).toEqual([1]); expect(r.upcoming.map((x) => x.id)).toEqual([3]); expect(r.blocked.map((x) => x.id)).toEqual([2, 4]);
  });
});
describe("Publishing Scheduler Service Fail-Closed", () => { afterEach(() => vi.unstubAllEnvs());
  it("ohne DB -> PRECONDITION_FAILED", async () => { vi.stubEnv("DATABASE_URL", "");
    await expect(getSchedule(now)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(listDueJobs()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); }); });
