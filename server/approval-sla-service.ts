/**
 * Sprint 21 — Approval SLA + Budget Guard, Persistenz.
 * Liest `approvals`. Ohne DB: PRECONDITION_FAILED (Fail-Closed).
 */
import { TRPCError } from "@trpc/server";
import { desc } from "drizzle-orm";
import { approvals } from "../drizzle/schema";
import { budgetGuard, buildSlaReport, isApprovalOverdue } from "../lib/approval-sla-logic";
import { getDb } from "./db";

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Datenbank ist nicht konfiguriert. SLA/Budget-Guard nicht verfuegbar." });
  return db;
}
async function loadApprovals(limit = 1000) {
  const db = await requireDb();
  return db.select().from(approvals).orderBy(desc(approvals.createdAt), desc(approvals.id)).limit(limit);
}
export async function getSlaReport() { return buildSlaReport(await loadApprovals(1000)); }

/** Ueberfaellige pending Approvals (neueste zuerst), Limit 1..500. */
export async function listOverdueApprovals(limit = 50) {
  const safe = Math.max(1, Math.min(500, Math.floor(limit) || 50));
  return (await loadApprovals(1000)).filter((r) => isApprovalOverdue(r)).slice(0, safe);
}
type PayloadLike = { amountCents?: unknown } | null | undefined;
function amountOf(payload: PayloadLike): number {
  const v = payload && typeof payload === "object" ? (payload as Record<string, unknown>).amountCents : undefined;
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
/** Budget-Guard: misst die Summe aller pending budget-Approvals. */
export async function getBudgetGuard(amountCents: number, limitCents?: number) {
  const rows = await loadApprovals(1000);
  const pendingBudgetCents = rows.filter((r) => r.kind === "budget" && r.status === "pending").reduce((s, r) => s + amountOf(r.payload as PayloadLike), 0);
  return budgetGuard({ amountCents, pendingBudgetCents, limitCents });
}