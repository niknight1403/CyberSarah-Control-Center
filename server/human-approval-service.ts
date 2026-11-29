/**
 * Human Approval Center — Persistenz (Etappe 4). Pending Post Queue
 * (approvals kind=publishing) + Budget-Freigaben (kind=budget).
 * decide() setzt approved/rejected + decidedBy/decidedAt, schreibt
 * agent_events (risk) und synchronisiert den zugehoerigen Draft.
 * Ohne DB: PRECONDITION_FAILED (Fail-Closed, keine erfundenen Zustaende).
 */
import { TRPCError } from "@trpc/server";
import { desc, eq } from "drizzle-orm";

import { agentEvents, approvals, draftQueue } from "../drizzle/schema";
import {
  buildApprovalQueue,
  canDecide,
  isApprovalDecision,
  summarizeApprovalQueue,
  validateApprovalDecision,
} from "../lib/human-approval-logic";
import { getDb } from "./db";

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
    .where(eq(approvals.kind, "publishing"))
    .orderBy(desc(approvals.createdAt), desc(approvals.id))
    .limit(clampLimit(limit));
  return rows.filter((row) => row.status === "pending");
}

function draftMatchesApproval(payload: unknown, approvalId: number): boolean {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  return (payload as Record<string, unknown>).approvalId === approvalId;
}

/**
 * Entscheidung treffen: nur pending ist entscheidbar. Setzt status,
 * decidedBy/decidedAt, schreibt agent_events und synchronisiert den
 * zugehoerigen Draft (publishing: Draft auf approved/rejected).
 */
export async function decideApproval(input: { id: number; decision: string; actorOpenId?: string }) {
  if (!isApprovalDecision(input.decision)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "decision muss approved oder rejected sein." });
  }
  const validation = validateApprovalDecision(input.id, input.decision);
  if (!validation.ok) throw new TRPCError({ code: "BAD_REQUEST", message: validation.error });
  const db = await requireDb();
  const [existing] = await db.select().from(approvals).where(eq(approvals.id, input.id)).limit(1);
  if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: `Approval ${input.id} nicht gefunden.` });
  if (!canDecide(existing.status)) {
    throw new TRPCError({
      code: "CONFLICT",
      message: `Approval ${input.id} ist nicht entscheidbar (status=${existing.status}).`,
    });
  }
  const [updated] = await db
    .update(approvals)
    .set({
      status: input.decision,
      decidedBy: input.actorOpenId ?? "admin",
      decidedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(approvals.id, input.id))
    .returning();
  await db.insert(agentEvents).values({
    agentKey: "risk",
    eventType: input.decision === "approved" ? "approval_approved" : "approval_rejected",
    actorOpenId: input.actorOpenId ?? null,
    payload: { approvalId: input.id, kind: existing.kind },
  });
  let draftSynced = false;
  if (existing.kind === "publishing" && updated) {
    const pendingDrafts = await db
      .select()
      .from(draftQueue)
      .where(eq(draftQueue.status, "pending"))
      .orderBy(desc(draftQueue.createdAt), desc(draftQueue.id))
      .limit(500);
    const match = pendingDrafts.find((draft) => draftMatchesApproval(draft.payload, input.id));
    if (match) {
      await db
        .update(draftQueue)
        .set({ status: input.decision, decidedAt: new Date(), decidedBy: input.actorOpenId ?? "admin" })
        .where(eq(draftQueue.id, match.id));
      draftSynced = true;
    }
  }
  return { approval: updated ?? existing, draftSynced };
}
