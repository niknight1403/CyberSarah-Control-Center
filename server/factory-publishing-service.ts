/** Sprint 18 — Factory Health + Publishing Ops, Persistenz. Fail-Closed. */
import { TRPCError } from "@trpc/server";
import { desc, eq } from "drizzle-orm";
import { approvals, draftQueue, publishingJobs } from "../drizzle/schema";
import { buildPublishingOps, prioritizePublishingQueue } from "../lib/factory-publishing-logic";
import { getDb } from "./db";
async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Datenbank ist nicht konfiguriert. Publishing-Daten nicht verfuegbar." });
  return db;
}
export async function getPublishingOps() {
  const db = await requireDb();
  const [appr, drafts, jobs] = await Promise.all([
    db.select().from(approvals).orderBy(desc(approvals.createdAt)).limit(500),
    db.select().from(draftQueue).orderBy(desc(draftQueue.createdAt)).limit(500),
    db.select().from(publishingJobs).orderBy(desc(publishingJobs.createdAt)).limit(500),
  ]);
  return buildPublishingOps({ approvals: appr.map((a) => ({ ...a })), drafts: drafts.map((d) => ({ ...d })), jobs: jobs.map((j) => ({ ...j })) });
}
export async function listPublishingOpsQueue(limit = 50) {
  const db = await requireDb();
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit) || 50));
  const appr = await db.select().from(approvals).where(eq(approvals.status, "pending")).orderBy(desc(approvals.createdAt)).limit(safeLimit);
  const drafts = await db.select().from(draftQueue).where(eq(draftQueue.status, "pending")).limit(safeLimit);
  const draftByKind = new Map(drafts.map((d) => [d.kind, d]));
  return prioritizePublishingQueue(appr.map((a) => ({ ...a }))).map((a) => ({ ...a, draftMatch: draftByKind.get(a.kind as never) ?? null }));
}