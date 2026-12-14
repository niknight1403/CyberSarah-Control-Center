/**
 * Sprint 29 — Publishing Scheduler (reine Funktionen, keine DB).
 * Plant nur: due/upcoming/blocked. KEIN Dispatch an Plattformen.
 * Due heisst zwingend: approved + scheduledFor <= now. Pending nie due.
 */
export interface SchedulerApproval {
  id: number;
  kind?: string | null;
  status?: string | null;
  payload?: Record<string, unknown> | null;
  scheduledFor?: Date | string | number | null;
  createdAt?: Date | string | number | null;
}
export interface SchedulerDraft {
  id: number;
  kind?: string | null;
  status?: string | null;
  title?: string | null;
  createdAt?: Date | string | number | null;
}
export interface ScheduledItem {
  source: "approval" | "draft";
  id: number;
  kind: string | null;
  status: string | null;
  scheduledFor: string | null;
  reason?: string;
}
function ms(v: Date | string | number | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  const n = v instanceof Date ? v.getTime() : typeof v === "number" ? v : Date.parse(v);
  return Number.isFinite(n) ? n : null;
}
export function approvalScheduledFor(a: SchedulerApproval): string | null {
  const t = ms(a.scheduledFor) ?? ms((a.payload as any)?.scheduledFor) ?? ms((a.payload as any)?.scheduled_for);
  return t === null ? null : new Date(t).toISOString();
}
