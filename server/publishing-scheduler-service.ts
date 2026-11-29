/**
 * Sprint 29 — Publishing Scheduler Persistenz. Plant nur, KEIN Dispatch.
 * Due = approved + scheduledFor <= now. Pending NIE due, kein Auto-Approve.
 * Fail-Closed ohne DB. Importiert exakt die existierenden Exporte.
 */
import { TRPCError } from "@trpc/server"; import { asc, desc, lte } from "drizzle-orm";
import { approvals, draftQueue, publishingJobs } from "../drizzle/schema";
import { approvalScheduledFor, type ScheduledItem, type SchedulerApproval } from "../lib/publishing-scheduler-logic";
import { getDb } from "./db";
async function requireDb() { const db = await getDb(); if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Datenbank ist nicht konfiguriert. Publishing Scheduler nicht verfuegbar." }); return db; }
export function classifySchedule(rows: SchedulerApproval[], now = new Date()): { due: ScheduledItem[]; upcoming: ScheduledItem[]; blocked: ScheduledItem[] } {
  const due: ScheduledItem[] = []; const upcoming: ScheduledItem[] = []; const blocked: ScheduledItem[] = [];
  for (const a of rows) { const sf = approvalScheduledFor(a); const item: ScheduledItem = { source: "approval", id: a.id, kind: a.kind ?? null, status: a.status ?? null, scheduledFor: sf };
    if (a.status !== "approved") { blocked.push({ ...item, reason: "nicht approved (pending/rejected) — kein Auto-Approve" }); continue; }
    if (!sf) { blocked.push({ ...item, reason: "approved, aber kein scheduledFor" }); continue; }
    (new Date(sf).getTime() <= now.getTime() ? due : upcoming).push(item); }
  return { due, upcoming, blocked }; }

export async function getSchedule(now = new Date()) { const db = await requireDb();
  const [appr, drafts] = await Promise.all([
    db.select().from(approvals).orderBy(desc(approvals.createdAt), desc(approvals.id)).limit(1000),
    db.select().from(draftQueue).orderBy(desc(draftQueue.createdAt), desc(draftQueue.id)).limit(1000)]);
  const c = classifySchedule(appr as SchedulerApproval[], now);
  return { generatedAt: now.toISOString(), ...c, drafts: drafts.map((d) => ({ id: d.id, kind: d.kind, status: d.status, title: d.title, scheduledFor: null, reason: "Draft ist kein Approval — nie due" })), dispatch: false, semantics: { due: "approved + scheduledFor <= now", pending: "nie due, kein Auto-Approve" } }; }
export async function listDueJobs() { const db = await requireDb();
  return db.select().from(publishingJobs).where(lte(publishingJobs.scheduledFor, new Date())).orderBy(asc(publishingJobs.scheduledFor)).limit(500); }
