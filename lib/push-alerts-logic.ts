/**
 * Sprint 33 — Push-Alert-/In-App-Logik, rein (kein Versand, kein I/O).
 * PUSH_ALERT_KINDS kennt nur die 5 In-App-Kategorien; buildAlert validiert
 * Titel/Body hart, summarizeAlerts zaehlt, isAlertDue prueft Faelligkeit.
 */
export const PUSH_ALERT_KINDS = ["approval_pending", "mission_blocked", "kill_switch", "drill_due", "ops_failed"] as const;
export type PushAlertKind = (typeof PUSH_ALERT_KINDS)[number];
export const PUSH_ALERT_SEVERITIES = ["info", "warning", "critical"] as const;
export type PushAlertSeverity = (typeof PUSH_ALERT_SEVERITIES)[number];
export type PushAlert = {
  kind: PushAlertKind; title: string; body: string; severity: PushAlertSeverity;
  unread: boolean; createdAt?: string | number | null; dueAt?: string | number | null; id?: number | string | null;
};
export type AlertSummary = { total: number; bySeverity: Record<PushAlertSeverity, number>; unread: number };
export function isPushAlertKind(v: string): v is PushAlertKind { return (PUSH_ALERT_KINDS as readonly string[]).includes(v); }
export function buildAlert(i: { kind: string; title: string; body: string; severity?: string; unread?: boolean; createdAt?: string | number | null; dueAt?: string | number | null; id?: number | string | null }): PushAlert | null {
  if (!isPushAlertKind(i.kind)) return null;
  const title = typeof i.title === "string" ? i.title.trim() : "";
  const body = typeof i.body === "string" ? i.body.trim() : "";
  if (title.length < 3 || title.length > 120) return null;
  if (body.length < 1 || body.length > 500) return null;
  const severity = (i.severity ?? "info") as PushAlertSeverity;
  if (!(PUSH_ALERT_SEVERITIES as readonly string[]).includes(severity)) return null;
  return { kind: i.kind, title, body, severity, unread: i.unread ?? true, createdAt: i.createdAt ?? null, dueAt: i.dueAt ?? null, id: i.id ?? null };
}
export function summarizeAlerts(alerts: readonly PushAlert[]): AlertSummary {
  const bySeverity: Record<PushAlertSeverity, number> = { info: 0, warning: 0, critical: 0 };
  let unread = 0;
  for (const a of Array.isArray(alerts) ? alerts : []) {
    const severity = a?.severity as PushAlertSeverity | undefined;
    if (severity && severity in bySeverity) bySeverity[severity] += 1;
    if (a?.unread) unread += 1;
  }
  return { total: Array.isArray(alerts) ? alerts.length : 0, bySeverity, unread };
}
function toTime(v: string | number | null | undefined): number | null { const t = typeof v === "string" ? Date.parse(v) : typeof v === "number" ? v : NaN; return Number.isFinite(t) ? (t as number) : null; }
export function isAlertDue(alert: PushAlert, now: number = Date.now()): boolean {
  if (!alert || !alert.unread) return false;
  const due = toTime(alert.dueAt);
  return due === null ? true : due <= now;
}
