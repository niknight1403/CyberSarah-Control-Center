/**
 * Sprint 21 — Approval SLA + Budget Guard, reine Logik.
 * Keine DB-/Netzwerk-Calls, keine erfundenen Budgets: Das Limit kommt
 * aus dem Aufruf (Payload) oder dem Env-Default (100000 Cent).
 */
export type ApprovalSlaLike = { id?: number; kind?: string | null; status?: string | null; createdAt?: Date | string | number | null; payload?: unknown };
/** SLA in Stunden: publishing 24h, budget 48h, sonst 72h. */
export function approvalSlaHours(kind: string | null | undefined): number {
  if (kind === "publishing") return 24;
  if (kind === "budget") return 48;
  return 72;
}
function toMs(v: ApprovalSlaLike["createdAt"]): number | null {
  if (v == null) return null;
  const ms = v instanceof Date ? v.getTime() : new Date(v).getTime();
  return Number.isNaN(ms) ? null : ms;
}
/** Ueberfaellig nur wenn pending und Alter > SLA. Kein Auto-Approve. */
export function isApprovalOverdue(a: ApprovalSlaLike, now: Date | number = Date.now()): boolean {
  if (a?.status !== "pending") return false;
  const created = toMs(a.createdAt); if (created == null) return false;
  const nowMs = now instanceof Date ? now.getTime() : now;
  return nowMs - created > approvalSlaHours(a.kind) * 3_600_000;
}
/** SLA-Report ueber alle Approvals (pending + overdue, aeltestes Alter). */
export function buildSlaReport(approvals: readonly ApprovalSlaLike[], now: Date | number = Date.now()): SlaReport {
  const nowMs = now instanceof Date ? now.getTime() : now;
  const overdueByKind: Record<string, number> = {};
  let pending = 0, overdue = 0, oldestAgeDays = 0;
  for (const a of approvals) {
    if (a.status !== "pending") continue;
    pending += 1;
    const created = toMs(a.createdAt);
    if (created != null) oldestAgeDays = Math.max(oldestAgeDays, Math.floor((nowMs - created) / 86_400_000));
    if (isApprovalOverdue(a, now)) { overdue += 1; const k = a.kind ?? "other"; overdueByKind[k] = (overdueByKind[k] ?? 0) + 1; }
  }
  return { pending, overdue, overdueByKind, oldestAgeDays: Math.max(0, oldestAgeDays) };
}
export const DEFAULT_BUDGET_LIMIT_CENTS = 100000;
export type BudgetGuardInput = { amountCents: number; pendingBudgetCents?: number; limitCents?: number | null; payload?: unknown };
export type BudgetGuardResult = { allowed: boolean; reason: string; remainingCents: number };
function limitFrom(input: BudgetGuardInput): number {
  if (typeof input.limitCents === "number" && Number.isFinite(input.limitCents) && input.limitCents > 0) return Math.floor(input.limitCents);
  const p = input.payload;
  if (p && typeof p === "object" && !Array.isArray(p)) { const v = (p as Record<string, unknown>).limitCents; if (typeof v === "number" && Number.isFinite(v) && v > 0) return Math.floor(v); }
  const env = Number(process.env.APPROVAL_BUDGET_LIMIT_CENTS);
  return Number.isFinite(env) && env > 0 ? Math.floor(env) : DEFAULT_BUDGET_LIMIT_CENTS;
}
/** Erlaubt nur amount>0 und pending+amount <= Limit (Fail-Closed bei 0/negativ). */
export function budgetGuard(input: BudgetGuardInput): BudgetGuardResult {
  const limit = limitFrom(input);
  const amount = Math.floor(Number(input.amountCents) || 0);
  const pending = Math.floor(Number(input.pendingBudgetCents) || 0);
  const remaining = limit - pending - amount;
  if (amount <= 0) return { allowed: false, reason: "amountCents muss > 0 sein.", remainingCents: Math.max(0, limit - pending) };
  if (remaining < 0) return { allowed: false, reason: "Budget-Limit ueberschritten.", remainingCents: 0 };
  return { allowed: true, reason: "innerhalb des Limits", remainingCents: remaining };
}

export type SlaReport = { pending: number; overdue: number; overdueByKind: Record<string, number>; oldestAgeDays: number };
