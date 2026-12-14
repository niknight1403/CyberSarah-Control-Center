/**
 * CyberSarah OS v5 — Autonomous Ops Service (Tageslauf mit Guardrails).
 *
 * - Kill-Switch: Risk-Agent "blocked" -> CONFLICT, kein Lauf.
 * - Tageslauf-Sperre: revenueJobs dedupeKey `autonomous-ops:YYYY-MM-DD`,
 *   ohne force bei completed -> { reused: true }.
 * - dryRun: Plan ohne Schreiben. Live: Job queued->completed +
 *   agent_events-Audit (agentKey governor, autonomous_ops_run).
 * - KEIN Auto-Approve, KEINE externen Schreibzugriffe. Fail-Closed ohne DB.
 */
import { TRPCError } from "@trpc/server";
import { count, desc, eq } from "drizzle-orm";

import { agentEvents, agents, approvals, missions, revenueJobs } from "../drizzle/schema";
import { buildOpsPlan, buildOpsSummary, validateOpsRun } from "../lib/autonomous-ops-logic";
import { getDb } from "./db";

const JOB_KIND = "autonomous-ops";
const RISK_AGENT_KEY = "risk";
const GOVERNOR_AGENT_KEY = "governor";

async function requireDb() {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Datenbank ist nicht konfiguriert. Autonomous Ops nicht verfuegbar.",
    });
  }
  return db;
}

/** Tages-Key (UTC) fuer die Tageslauf-Sperre. */
function dayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Kill-Switch: true, wenn der Risk-Agent auf blocked steht. */
async function checkKillSwitch(db: Awaited<ReturnType<typeof requireDb>>): Promise<boolean> {
  const [risk] = await db
    .select({ status: agents.status })
    .from(agents)
    .where(eq(agents.key, RISK_AGENT_KEY))
    .limit(1);
  return risk?.status === "blocked";
}

/** Zaehlt offene Freigaben, aktive Missionen und ausstehende Jobs. */
async function collectCounts(db: Awaited<ReturnType<typeof requireDb>>) {
  const [pendingApprovalsRow, activeMissionsRow, pendingJobsRow] = await Promise.all([
    db.select({ value: count() }).from(approvals).where(eq(approvals.status, "pending")),
    db.select({ value: count() }).from(missions).where(eq(missions.status, "active")),
    db
      .select({ value: count() })
      .from(revenueJobs)
      .where(eq(revenueJobs.status, "queued")),
  ]);
  return {
    pendingApprovals: pendingApprovalsRow[0]?.value ?? 0,
    activeMissions: activeMissionsRow[0]?.value ?? 0,
    pendingJobs: pendingJobsRow[0]?.value ?? 0,
  };
}

export type RunAutonomousOpsOptions = {
  force?: boolean;
  dryRun?: boolean;
  actorOpenId?: string;
};

/**
 * Autonomer Tageslauf: Kill-Switch -> Tageslauf-Sperre -> Plan.
 * dryRun schreibt nichts. Live legt den Job an (queued -> completed)
 * und schreibt das agent_events-Audit. Gibt { reused: true } zurueck,
 * wenn der heutige Lauf ohne force bereits completed ist.
 */

export async function runAutonomousOps(options: RunAutonomousOpsOptions = {}) {
  const check = validateOpsRun(options);
  if (!check.ok) {
    throw new TRPCError({ code: "BAD_REQUEST", message: check.error ?? "Ungueltiger Lauf-Request." });
  }
  const db = await requireDb();
  const killSwitchActive = await checkKillSwitch(db);
  if (killSwitchActive) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "Kill-Switch aktiv (Risk-Agent blockiert) — autonomer Tageslauf blockiert.",
    });
  }
  const counts = await collectCounts(db);
  const plan = buildOpsPlan({ ...counts, killSwitchActive });
  const dryRun = options.dryRun === true;
  const key = `autonomous-ops:${dayKey()}`;
  if (dryRun) {
    return { ok: true as const, dryRun: true as const, reused: false as const, key, plan, job: null };
  }
  if (options.force !== true) {
    const [existing] = await db
      .select()
      .from(revenueJobs)
      .where(eq(revenueJobs.dedupeKey, key))
      .limit(1);
    if (existing?.status === "completed") {
      return { ok: true as const, dryRun: false as const, reused: true as const, key, plan: null, job: existing };
    }
  }
  const [job] = await db
    .insert(revenueJobs)
    .values({ dedupeKey: key, kind: JOB_KIND, status: "queued", payload: { startedAt: new Date().toISOString() } })
    .returning();
  await db
    .update(revenueJobs)
    .set({ status: "completed", result: { steps: plan.steps.map((s) => s.key), counts }, updatedAt: new Date() })
    .where(eq(revenueJobs.dedupeKey, key));
  await db
    .insert(agentEvents)
    .values({
      agentKey: GOVERNOR_AGENT_KEY,
      eventType: "autonomous_ops_run",
      actorOpenId: options.actorOpenId ?? null,
      payload: { steps: plan.steps, counts, key },
    })
    .catch(() => undefined);
  return { ok: true as const, dryRun: false as const, reused: false as const, key, plan, job: job ?? null };
}

/** Letzte autonomous-ops-Laeufe (neueste zuerst). */
export async function listOpsRuns(limit = 20) {
  const db = await requireDb();
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const jobs = await db
    .select()
    .from(revenueJobs)
    .where(eq(revenueJobs.kind, JOB_KIND))
    .orderBy(desc(revenueJobs.createdAt), desc(revenueJobs.id))
    .limit(safeLimit);
  return { jobs, summary: buildOpsSummary({ jobs }) };
}

/** Aktueller Ops-Status: Zaehler + Kill-Switch + Plan. */
export async function getOpsStatus() {
  const db = await requireDb();
  const killSwitchActive = await checkKillSwitch(db);
  const counts = await collectCounts(db);
  const plan = buildOpsPlan({ ...counts, killSwitchActive });
  return { counts, killSwitchActive, plan, generatedAt: new Date().toISOString() };
}

