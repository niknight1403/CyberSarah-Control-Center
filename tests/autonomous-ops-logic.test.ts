/**
 * Autonomous Ops (OS v5): reine Logik + Fail-Closed des Service.
 * Ohne DATABASE_URL muss der Service ehrlich PRECONDITION_FAILED melden.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AUTONOMOUS_OPS_LABELS,
  AUTONOMOUS_OPS_STEPS,
  buildOpsPlan,
  buildOpsSummary,
  isOpsBlocked,
  validateOpsRun,
} from "../lib/autonomous-ops-logic";
import {
  getOpsStatus,
  listOpsRuns,
  runAutonomousOps,
} from "../server/autonomous-ops-service";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("AUTONOMOUS_OPS_STEPS", () => {
  it("definiert die 5 Schritte in verbindlicher Reihenfolge", () => {
    expect(AUTONOMOUS_OPS_STEPS).toEqual([
      "catalog_sync",
      "mission_advance",
      "revenue_scan",
      "approval_reminder",
      "health_check",
    ]);
    expect(AUTONOMOUS_OPS_LABELS.catalog_sync).toBe("Katalog-Sync planen");
    expect(AUTONOMOUS_OPS_LABELS.approval_reminder).toContain("Freigaben");
  });
});

describe("buildOpsPlan", () => {
  it("plant alle 5 Schritte und markiert abhaengige Schritte nach Zaehlern", () => {
    const plan = buildOpsPlan({
      pendingApprovals: 2,
      activeMissions: 1,
      pendingJobs: 3,
      killSwitchActive: false,
    });
    expect(plan.blocked).toBe(false);
    expect(plan.blockReason).toBeNull();
    expect(plan.steps.map((s) => s.key)).toEqual([...AUTONOMOUS_OPS_STEPS]);
    expect(plan.steps.every((s) => s.ready)).toBe(true);
  });

  it("deaktiviert abhaengige Schritte bei leeren Zaehlern (keine erfundenen Daten)", () => {
    const plan = buildOpsPlan({
      pendingApprovals: 0,
      activeMissions: 0,
      pendingJobs: 0,
      killSwitchActive: false,
    });
    const byKey = Object.fromEntries(plan.steps.map((s) => [s.key, s.ready]));
    expect(byKey).toEqual({
      catalog_sync: true,
      mission_advance: false,
      revenue_scan: false,
      approval_reminder: false,
      health_check: true,
    });
  });

  it("blockiert alle Schritte bei Kill-Switch", () => {
    const plan = buildOpsPlan({
      pendingApprovals: 5,
      activeMissions: 5,
      pendingJobs: 5,
      killSwitchActive: true,
    });
    expect(plan.blocked).toBe(true);
    expect(plan.blockReason).toContain("Kill-Switch");
    expect(plan.steps.every((s) => !s.ready)).toBe(true);
  });
});


describe("validateOpsRun", () => {
  it("akzeptiert normale Requests und lehnt force+dryRun ab", () => {
    expect(validateOpsRun({})).toEqual({ ok: true, error: null });
    expect(validateOpsRun({ force: true })).toEqual({ ok: true, error: null });
    expect(validateOpsRun({ dryRun: true })).toEqual({ ok: true, error: null });
    const bad = validateOpsRun({ force: true, dryRun: true });
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain("force");
  });
});

describe("buildOpsSummary", () => {
  it("summiert Laeufe ehrlich und findet den letzten Lauf", () => {
    const summary = buildOpsSummary({
      jobs: [
        { status: "completed", updatedAt: "2026-01-01T00:00:00Z" },
        { status: "completed", updatedAt: "2026-01-03T00:00:00Z" },
        { status: "failed", updatedAt: "2026-01-02T00:00:00Z" },
        { status: "deferred", updatedAt: "2026-01-04T00:00:00Z" },
      ],
    });
    expect(summary).toEqual({
      totalRuns: 4,
      completed: 2,
      deferred: 1,
      blocked: 1,
      lastRunAt: "2026-01-04T00:00:00.000Z",
    });
    expect(buildOpsSummary({ jobs: [] })).toEqual({
      totalRuns: 0,
      completed: 0,
      deferred: 0,
      blocked: 0,
      lastRunAt: null,
    });
  });
});

describe("isOpsBlocked", () => {
  it("spiegelt den Kill-Switch", () => {
    expect(isOpsBlocked(true)).toBe(true);
    expect(isOpsBlocked(false)).toBe(false);
  });
});

describe("Service Fail-Closed ohne DB", () => {
  it("meldet run/list/status als PRECONDITION_FAILED", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(runAutonomousOps()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(listOpsRuns()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(getOpsStatus()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});

