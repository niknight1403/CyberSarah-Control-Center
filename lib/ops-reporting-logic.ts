/**
 * CyberSarah OS v5 — Ops Reporting, reine Logik (keine DB, kein I/O).
 * Baut Tages-/Wochen-Reports aus realen Ops-Laeufen, kein Auto-Approve,
 * keine erfundenen Zahlen.
 */

export const OPS_REPORT_KINDS = ["daily", "weekly"] as const;
export type OpsReportKind = (typeof OPS_REPORT_KINDS)[number];

export function isOpsReportKind(value: unknown): value is OpsReportKind {
  return value === "daily" || value === "weekly";
}

export type OpsRunLike = {
  kind: string;
  status: string;
  createdAt?: string | Date | null;
};

export type OpsReport = {
  runs: number;
  created: number;
  pendingApprovals: number;
  topKinds: { kind: string; count: number }[];
  generatedAt: string;
};

export function buildOpsReport(input: {
  opsRuns: readonly OpsRunLike[];
  catalogSyncs?: number;
  discoveries?: number;
  approvals?: readonly { status: string }[];
}): OpsReport {
  const runs = input.opsRuns;
  const created = runs.filter((r) => r.status === "created" || r.status === "completed").length;
  const pendingApprovals = (input.approvals ?? []).filter((a) => a.status === "pending").length;
  const byKind = new Map<string, number>();
  for (const run of runs) byKind.set(run.kind, (byKind.get(run.kind) ?? 0) + 1);
  const topKinds = [...byKind.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count);
  return {
    runs: runs.length,
    created,
    pendingApprovals,
    topKinds,
    generatedAt: new Date().toISOString(),
  };
}

export type SchedulerJobLike = {
  kind: string;
  createdAt?: string | Date | null;
  updatedAt?: string | Date | null;
  status?: string;
};

export type SchedulerSummary = {
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  missedRuns: number;
};

/** Scheduler-Intervall je Kind in Tagen (reine Ableitung, keine I/O). */
export const SCHEDULER_INTERVAL_DAYS: Record<string, number> = {
  "autonomous-ops": 1,
  catalog_sync: 1,
  "free-revenue-discovery": 1,
  "reach-autopilot": 1,
};

export function summarizeScheduler(input: {
  jobs: readonly SchedulerJobLike[];
  nextRunAt?: string | Date | null;
  now?: string | Date;
}): SchedulerSummary {
  const now = input.now ? new Date(input.now) : new Date();
  const times = input.jobs
    .map((j) => new Date(j.updatedAt ?? j.createdAt ?? 0).getTime())
    .filter((t) => Number.isFinite(t) && t > 0)
    .sort((a, b) => b - a);
  const lastRunAt = times.length > 0 ? new Date(times[0]).toISOString() : null;
  const enabled = input.jobs.length > 0;
  let missedRuns = 0;
  for (const job of input.jobs) {
    const interval = SCHEDULER_INTERVAL_DAYS[job.kind] ?? 1;
    const last = new Date(job.updatedAt ?? job.createdAt ?? 0).getTime();
    if (!Number.isFinite(last) || last <= 0) {
      missedRuns += 1;
      continue;
    }
    const elapsedDays = Math.floor((now.getTime() - last) / 86_400_000);
    if (elapsedDays > interval) missedRuns += Math.floor(elapsedDays / interval) - 1;
  }
  const nextRunAt =
    input.nextRunAt != null
      ? new Date(input.nextRunAt).toISOString()
      : lastRunAt
        ? new Date(new Date(lastRunAt).getTime() + 86_400_000).toISOString()
        : null;
  return { enabled, lastRunAt, nextRunAt, missedRuns };
}

