/**
 * Sprint 33 — Push-Alerts Service (nur In-App-Sicht, KEIN externer Versand).
 * Liest agent_events (approval-/kill-switch-/ops-Events, letzte 200,
 * JS-Filter) + pending Approvals. markAlertRead schreibt nur einen Audit-Event
 * (agent_events), kein Spam. Ohne DB: PRECONDITION_FAILED.
 */
import { TRPCError } from "@trpc/server";
import { desc } from "drizzle-orm";
import { agentEvents, approvals } from "../drizzle/schema";
import { buildAlert, summarizeAlerts } from "../lib/push-alerts-logic";
import { getDb } from "./db";
async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Datenbank ist nicht konfiguriert. Push-Alerts nicht verfuegbar." });
  return db;
}
function kindFor(eventType: string): "approval_pending" | "kill_switch" | "ops_failed" | null {
  if (eventType.startsWith("approval_")) return "approval_pending";
  if (eventType.startsWith("kill_switch")) return "kill_switch";
  if (eventType.startsWith("autonomous_ops_run")) return "ops_failed";
  return null;
}
export async function getAlerts(limit = 50) {
  const db = await requireDb();
  const safe = Math.max(1, Math.min(200, Math.floor(limit) || 50));
  const [events, pending] = await Promise.all([
    db.select().from(agentEvents).orderBy(desc(agentEvents.createdAt), desc(agentEvents.id)).limit(200),
    db.select().from(approvals).orderBy(desc(approvals.createdAt), desc(approvals.id)).limit(200),
  ]);
  const alerts = events.flatMap((row) => {
    const kind = kindFor(row.eventType);
    if (!kind) return [];
    const payload = (row.payload ?? {}) as Record<string, unknown>;
    const read = payload.alertRead === true || payload.read === true;
    const failed = typeof payload.status === "string" ? payload.status === "failed" : true;
    const alert = buildAlert({ kind, title: typeof payload.title === "string" ? payload.title : row.eventType, body: typeof payload.body === "string" ? payload.body : row.eventType, severity: kind === "kill_switch" ? "critical" : failed ? "warning" : "info", unread: !read, createdAt: row.createdAt.toISOString(), id: row.id });
    return alert ? [{ ...alert, source: "agent_event", eventType: row.eventType }] : [];
  });
  const pendingAlerts = pending.filter((r) => r.status === "pending").map((r) => buildAlert({ kind: "approval_pending", title: `Freigabe ausstehend: ${r.kind}`, body: `Approval #${r.id} wartet auf Entscheidung.`, severity: "warning", unread: true, createdAt: r.createdAt.toISOString(), id: r.id })).filter(Boolean).map((a) => ({ ...a!, source: "approval", eventType: "approval_pending" }));
  const all = [...alerts, ...pendingAlerts].slice(0, safe);
  return { alerts: all, summary: summarizeAlerts(all as never), generatedAt: new Date().toISOString() };
}
/** Nur Audit: schreibt agent_events alert_read (kein Push, kein Spam). */
export async function markAlertRead(id: number) {
  const db = await requireDb();
  if (!Number.isInteger(id) || id <= 0) throw new TRPCError({ code: "BAD_REQUEST", message: "id muss eine positive Zahl sein." });
  await db.insert(agentEvents).values({ agentKey: "push-alerts", eventType: "alert_read", payload: { alertId: id, read: true } });
  return { ok: true, id, generatedAt: new Date().toISOString() };
}
