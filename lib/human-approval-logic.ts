/**
 * CyberSarah OS v5 — Human Approval Center, reine Logik (Etappe 4).
 * KEINE Datenbank-, Import- oder Netzwerk-Calls (keine DB-Imports). Nur
 * Guards + Aggregationen fuer `approvals` (kind, status, payload, ...).
 * kinds: publishing (Pending Post Queue), budget (payload.amountCents),
 * content, mission, other. statuses: pending, approved, rejected, expired.
 * Nur `pending` ist entscheidbar; `expired` bewusst nicht.
 * Watchdog/Self-Healing (server/self-healing.ts) bleibt unveraendert: nur
 * lesend referenziert, niemals dupliziert. Kein Kill-Switch hier — keine
 * Cross-Abhaengigkeit zu parallelen Dateien.
 * Persistenz: server/human-approval-service.ts, Endpunkte: -router.ts.
 */

/** Bekannte Approval-Kinds (Tabelle `approvals.kind`). */
export const APPROVAL_KINDS = ["publishing", "budget", "content", "mission", "other"] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

/** Bekannte Approval-Status (Tabelle `approvals.status`). */
export const APPROVAL_STATUSES = ["pending", "approved", "rejected", "expired"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/** Entscheidbare Endzustaende: nur approved oder rejected. */
export const APPROVAL_DECISIONS = ["approved", "rejected"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

/** Minimalstruktur, die alle Queue-Funktionen von `approvals`-Zeilen brauchen. */
export type ApprovalLike = {
  id?: number;
  kind: string;
  status: string;
  createdAt?: Date | string | number | null;
  decidedAt?: Date | string | number | null;
  decidedBy?: string | null;
  requestedBy?: string | null;
  payload?: unknown;
};

export type ApprovalCounts = Record<ApprovalStatus, number>;
/** Counts je Kind (alle Eintraege, unabhaengig vom Status). */
export type ApprovalByKind = Record<ApprovalKind, number>;

export type ApprovalQueue<T extends ApprovalLike = ApprovalLike> = {
  pending: T[];
  decided: T[];
  counts: ApprovalCounts;
  byKind: ApprovalByKind;
};

export type ApprovalSummary = {
  totalPending: number;
  totalDecided: number;
  pendingByKind: ApprovalByKind;
  oldestPendingAt: Date | null;
};

export function isApprovalKind(value: string): value is ApprovalKind {
  return (APPROVAL_KINDS as readonly string[]).includes(value);
}
export function isApprovalStatus(value: string): value is ApprovalStatus {
  return (APPROVAL_STATUSES as readonly string[]).includes(value);
}
export function isApprovalDecision(value: string): value is ApprovalDecision {
  return (APPROVAL_DECISIONS as readonly string[]).includes(value);
}

/**
 * Nur `pending` ist entscheidbar (-> approved | rejected).
 * `approved`, `rejected` und `expired` sind nicht (mehr) entscheidbar;
 * unbekannte Status ebenfalls nicht (Fail-Closed).
 */
export function canDecide(status: string): boolean {
  return status === "pending";
}

function emptyCounts(): ApprovalCounts {
  return { pending: 0, approved: 0, rejected: 0, expired: 0 };
}
function emptyByKind(): ApprovalByKind {
  return { publishing: 0, budget: 0, content: 0, mission: 0, other: 0 };
}
function toDate(value: Date | string | number | null | undefined): Date | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function buildApprovalQueue<T extends ApprovalLike>(approvals: readonly T[]): ApprovalQueue<T> {
  const counts = emptyCounts();
  const byKind = emptyByKind();
  const pending: T[] = [];
  const decided: T[] = [];
  for (const approval of approvals) {
    if (isApprovalStatus(approval.status)) counts[approval.status] += 1;
    if (isApprovalKind(approval.kind)) byKind[approval.kind] += 1;
    if (approval.status === "pending") pending.push(approval);
    else decided.push(approval);
  }
  return { pending, decided, counts, byKind };
}

export function summarizeApprovalQueue(approvals: readonly ApprovalLike[]): ApprovalSummary {
  const queue = buildApprovalQueue(approvals);
  const pendingByKind = emptyByKind();
  let oldestPendingAt: Date | null = null;
  for (const approval of queue.pending) {
    if (isApprovalKind(approval.kind)) pendingByKind[approval.kind] += 1;
    const created = toDate(approval.createdAt);
    if (created && (!oldestPendingAt || created < oldestPendingAt)) oldestPendingAt = created;
  }
  return {
    totalPending: queue.pending.length,
    totalDecided: queue.decided.length,
    pendingByKind,
    oldestPendingAt,
  };
}

export function approvalAgeDays(createdAt: Date | string | number | null | undefined, now: Date = new Date()): number | null {
  const created = toDate(createdAt);
  if (!created) return null;
  const days = (now.getTime() - created.getTime()) / 86_400_000;
  return Math.max(0, days);
}

export function validateApprovalDecision(
  id: number,
  decision: string,
): { ok: true } | { ok: false; error: string } {
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "id muss eine positive ganze Zahl sein." };
  if (!isApprovalDecision(decision)) return { ok: false, error: "decision muss approved oder rejected sein." };
  return { ok: true };
}
