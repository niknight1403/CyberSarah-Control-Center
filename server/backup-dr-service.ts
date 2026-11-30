/**
 * Sprint 34 — Backup/Restore/DR Service (KEIN Restore, KEINE Secrets).
 * getSettingsBackupSummary existiert serverseitig NICHT (nur Client-Logik
 * lib/settings-backup* — verschluesselte Client-Backups, kein Server-Nachweis)
 * → ehrlich {ready:false, reason:not_implemented} + Counts aus revenueJobs
 * (kind backup_*) und agent_events als Backup-Nachweise. Ohne DB: PRECONDITION_FAILED.
 */
import { TRPCError } from "@trpc/server";
import { desc } from "drizzle-orm";
import { agentEvents, revenueJobs } from "../drizzle/schema";
import { BACKUP_DR_CHECKS, buildDrReport, summarizeDr } from "../lib/backup-dr-logic";
import { getDb } from "./db";
async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Datenbank ist nicht konfiguriert. Backup-DR nicht verfuegbar." });
  return db;
}
export async function listBackups(limit = 50) {
  const db = await requireDb();
  const safe = Math.max(1, Math.min(200, Math.floor(limit) || 50));
  const rows = await db.select().from(revenueJobs).orderBy(desc(revenueJobs.createdAt), desc(revenueJobs.id)).limit(500);
  const backups = rows.filter((r) => r.kind.startsWith("backup_")).slice(0, safe).map((r) => ({ id: r.id, kind: r.kind, status: r.status, createdAt: r.createdAt }));
  return { backups, total: backups.length, generatedAt: new Date().toISOString() };
}
export async function getDrReport() {
  const db = await requireDb();
  const [jobs, events] = await Promise.all([
    db.select().from(revenueJobs).orderBy(desc(revenueJobs.createdAt), desc(revenueJobs.id)).limit(500),
    db.select().from(agentEvents).orderBy(desc(agentEvents.createdAt), desc(agentEvents.id)).limit(500),
  ]);
  const backups = jobs.filter((r) => r.kind.startsWith("backup_"));
  const backupEvents = events.filter((r) => r.eventType.startsWith("backup_"));
  const summary = summarizeDr({ backups: [...backups.map((r) => ({ createdAt: r.createdAt.toISOString() })), ...backupEvents.map((r) => ({ createdAt: r.createdAt.toISOString() }))] });
  const base = buildDrReport({ checks: Object.fromEntries(BACKUP_DR_CHECKS.map((c) => [c, "unknown"])), lastBackupAt: summary.lastBackupAt });
  return { ...base, ready: false, reason: "not_implemented" as const, summary, evidence: { revenueBackupJobs: backups.length, agentBackupEvents: backupEvents.length }, generatedAt: new Date().toISOString() };
}
