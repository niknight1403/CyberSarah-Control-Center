/**
 * CyberSarah OS v5 — Ops Reporting Service (Sprint 25).
 * getOpsReport(kind): revenueJobs (autonomous-ops, catalog_sync,
 * free-revenue-discovery, reach-autopilot) + approvals counts.
 * getSchedulerStatus(): revenueJobs, letzter Lauf je Kind.
 * Ohne DB: PRECONDITION_FAILED. Keine Secrets, kein Auto-Approve.
 */
import { TRPCError } from "@trpc/server";
import { desc, inArray } from "drizzle-orm";

import { approvals, revenueJobs } from "../drizzle/schema";
import {
  buildOpsReport,
  isOpsReportKind,
  summarizeScheduler,
  type OpsReportKind,
} from "../lib/ops-reporting-logic";
import { getDb } from "./db";

async function requireDb() {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Datenbank ist nicht konfiguriert. Ops Reporting nicht verfuegbar.",
    });
  }
  return db;
}

const OPS_JOB_KINDS = [
  "autonomous-ops",
  "catalog_sync",
  "free-revenue-discovery",
  "reach-autopilot",
] as const;

export async function getOpsReport(kind: OpsReportKind = "daily") {
  if (!isOpsReportKind(kind)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "kind muss daily oder weekly sein." });
  }
  const db = await requireDb();
  const cutoff = new Date(Date.now() - (kind === "weekly" ? 7 : 1) * 86_400_000);
  const jobs = await db
    .select()
    .from(revenueJobs)
    .where(inArray(revenueJobs.kind, [...OPS_JOB_KINDS]))
    .orderBy(desc(revenueJobs.createdAt), desc(revenueJobs.id))
    .limit(500);
  const inWindow = jobs.filter((j) => new Date(j.createdAt) >= cutoff);
  const approvalRows = await db
    .select({ status: approvals.status })
    .from(approvals)
    .limit(500);
  const report = buildOpsReport({
    opsRuns: inWindow.map((j) => ({ kind: j.kind, status: j.status, createdAt: j.createdAt })),
    catalogSyncs: inWindow.filter((j) => j.kind === "catalog_sync").length,
    discoveries: inWindow.filter((j) => j.kind === "free-revenue-discovery").length,
    approvals: approvalRows,
  });
  return { kind, ...report, windowFrom: cutoff.toISOString() };
}


/** Scheduler-Status: letzter Lauf je Kind aus revenueJobs. */
export async function getSchedulerStatus() {
  const db = await requireDb();
  const jobs = await db
    .select({ kind: revenueJobs.kind, status: revenueJobs.status, createdAt: revenueJobs.createdAt, updatedAt: revenueJobs.updatedAt })
    .from(revenueJobs)
    .where(inArray(revenueJobs.kind, [...OPS_JOB_KINDS]))
    .orderBy(desc(revenueJobs.updatedAt), desc(revenueJobs.id))
    .limit(200);
  const byKind: Record<string, { lastRunAt: string | null; status: string }> = {};
  for (const job of jobs) {
    if (!byKind[job.kind]) {
      byKind[job.kind] = { lastRunAt: new Date(job.updatedAt).toISOString(), status: job.status };
    }
  }
  const summary = summarizeScheduler({
    jobs: jobs.map((j) => ({ kind: j.kind, status: j.status, createdAt: j.createdAt, updatedAt: j.updatedAt })),
  });
  return { ...summary, byKind, generatedAt: new Date().toISOString() };
}

