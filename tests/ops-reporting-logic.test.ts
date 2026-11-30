/**
 * Ops Reporting (Sprint 25): reine Logik + Fail-Closed des Service.
 * Ohne DATABASE_URL muss der Service ehrlich PRECONDITION_FAILED melden.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  OPS_REPORT_KINDS,
  buildOpsReport,
  isOpsReportKind,
  summarizeScheduler,
} from "../lib/ops-reporting-logic";
import { getOpsReport, getSchedulerStatus } from "../server/ops-reporting-service";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("OPS_REPORT_KINDS / buildOpsReport", () => {
  it("definiert daily und weekly", () => {
    expect(OPS_REPORT_KINDS).toEqual(["daily", "weekly"]);
    expect(isOpsReportKind("daily")).toBe(true);
    expect(isOpsReportKind("monthly")).toBe(false);
  });

  it("zaehlt Runs, Created und Pending Approvals (keine erfundenen Zahlen)", () => {
    const report = buildOpsReport({
      opsRuns: [
        { kind: "autonomous-ops", status: "completed" },
        { kind: "catalog_sync", status: "created" },
        { kind: "catalog_sync", status: "queued" },
      ],
      catalogSyncs: 2,
      discoveries: 0,
      approvals: [{ status: "pending" }, { status: "approved" }],
    });
    expect(report.runs).toBe(3);
    expect(report.created).toBe(2);
    expect(report.pendingApprovals).toBe(1);
    expect(report.topKinds[0]).toEqual({ kind: "catalog_sync", count: 2 });
  });
});

describe("summarizeScheduler", () => {
  it("meldet enabled mit last/next Run bei Jobs", () => {
    const summary = summarizeScheduler({
      jobs: [{ kind: "autonomous-ops", status: "completed", updatedAt: "2026-01-01T00:00:00Z" }],
      now: "2026-01-01T12:00:00Z",
    });
    expect(summary.enabled).toBe(true);
    expect(summary.lastRunAt).toBe("2026-01-01T00:00:00.000Z");
    expect(summary.missedRuns).toBe(0);
  });

  it("meldet disabled ohne Jobs und missedRuns bei Ueberfaelligkeit", () => {
    expect(summarizeScheduler({ jobs: [] }).enabled).toBe(false);
    const overdue = summarizeScheduler({
      jobs: [{ kind: "autonomous-ops", status: "completed", updatedAt: "2026-01-01T00:00:00Z" }],
      now: "2026-01-05T00:00:00Z",
    });
    expect(overdue.missedRuns).toBeGreaterThan(0);
  });
});

describe("Service Fail-Closed ohne DB", () => {
  it("meldet report/scheduler als PRECONDITION_FAILED", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(getOpsReport()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(getSchedulerStatus()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});

