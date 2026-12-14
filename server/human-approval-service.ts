/**
 * Human Approval Center — Persistenz (Etappe 4). Pending Post Queue
 * (approvals kind=publishing) + Budget-Freigaben (kind=budget).
 * decide() setzt approved/rejected + decidedBy/decidedAt, schreibt
 * agent_events (risk) und synchronisiert den zugehoerigen Draft.
 * Ohne DB: PRECONDITION_FAILED (Fail-Closed, keine erfundenen Zustaende).
 */
import { TRPCError } from "@trpc/server";
import { and, desc, eq, sql } from "drizzle-orm";

import { agentEvents, approvals, draftQueue } from "../drizzle/schema";
import {
  buildApprovalQueue,
  canDecide,
  isApprovalDecision,
  summarizeApprovalQueue,
  validateApprovalDecision,
} from "../lib/human-approval-logic";
import { getDb } from "./db";
import { decideDraftTx } from "./draft-engine";

async function requireDb() {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Datenbank ist nicht konfiguriert. Approval-Queue nicht verfuegbar.",
    });
  }
  return db;
}

function clampLimit(limit: number | undefined): number {
  const value = typeof limit === "number" && Number.isFinite(limit) ? Math.floor(limit) : 50;
  return Math.max(1, Math.min(500, value));
}

/** Alle Approvals, neueste zuerst (Queue-Logik des Moduls inklusive). */
export async function listApprovalQueue(limit = 50) {
  const db = await requireDb();
  const rows = await db
    .select()
    .from(approvals)
    .orderBy(desc(approvals.createdAt), desc(approvals.id))
    .limit(clampLimit(limit));
  return { approvals: rows, queue: buildApprovalQueue(rows) };
}

export async function getApprovalSummary() {
  const db = await requireDb();
  const rows = await db
    .select()
    .from(approvals)
    .orderBy(desc(approvals.createdAt), desc(approvals.id))
    .limit(1000);
  return { summary: summarizeApprovalQueue(rows), queue: buildApprovalQueue(rows) };
}

/** Pending Post Queue: approvals kind=publishing, status=pending. */
export async function listPendingPosts(limit = 50) {
  const db = await requireDb();
  const rows = await db
    .select()
    .from(approvals)
    .where(and(eq(approvals.kind, "publishing"), eq(approvals.status, "pending")))
    .orderBy(desc(approvals.createdAt), desc(approvals.id))
    .limit(clampLimit(limit));
  return rows;
}

/** Approval, audit, linked draft and publishing job commit together. */
export async function decideApproval(input: { id: number; decision: string; actorOpenId?: string }) {
  const db = await requireDb();
  return decideApprovalDb(db, input);
}

export async function decideApprovalDb(
  db: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "transaction">,
  input: { id: number; decision: string; actorOpenId?: string },
) {
  const decision = input.decision;
  if (!isApprovalDecision(decision)) throw new TRPCError({ code: "BAD_REQUEST", message: "Ungueltige Entscheidung." });
  const validation = validateApprovalDecision(input.id, decision);
  if (!validation.ok) throw new TRPCError({ code: "BAD_REQUEST", message: validation.error });
  const actor = input.actorOpenId?.trim();
  if (!actor || actor.length > 64) throw new TRPCError({ code: "BAD_REQUEST", message: "Authentifizierter Entscheider fehlt." });
  return db.transaction(async tx => {
    const [existing] = await tx.select().from(approvals)
      .where(eq(approvals.id, input.id)).limit(1).for("update");
    if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Approval nicht gefunden." });
    if (!canDecide(existing.status)) throw new TRPCError({ code: "CONFLICT", message: "Approval ist nicht mehr offen." });
    let draftSynced = false;
    let publishingJobId: number | null = null;
    if (existing.kind === "publishing") {
      const match = JSON.stringify({ approvalId: input.id });
      const linked = await tx.select().from(draftQueue).where(and(eq(draftQueue.kind, "content"),
        sql`${draftQueue.payload} @> ${match}::jsonb`)).limit(2).for("update");
      if (linked.length !== 1) {
        if (decision === "approved" || linked.length > 1)
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Eindeutiger Content-Entwurf fehlt." });
      } else {
        const result = await decideDraftTx(tx, linked[0]!.id, decision === "approved" ? "approve" : "reject", actor, input.id);
        if (!result) throw new TRPCError({ code: "CONFLICT", message: "Verknuepfter Entwurf nicht mehr offen." });
        draftSynced = true;
        publishingJobId = result.processing?.jobId ?? null;
      }
    }
    const [updated] = await tx.update(approvals).set({ status: decision, decidedBy: actor,
      decidedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(approvals.id, input.id), eq(approvals.status, "pending"))).returning();
    if (!updated) throw new TRPCError({ code: "CONFLICT", message: "Approval bereits entschieden." });
    await tx.insert(agentEvents).values({ agentKey: "risk",
      eventType: decision === "approved" ? "approval_approved" : "approval_rejected",
      actorOpenId: actor, payload: { approvalId: input.id, kind: existing.kind, publishingJobId } });
    return { approval: updated, draftSynced, publishingJobId };
  });
}
