/**
 * CyberSarah OS v5 — Risk Audit Service (Sprint 22).
 * getRiskAudit(): agent_events (kill_switch_*, approval_*) + agents + approvals.
 * runKillSwitchDrill(): echter Drill engage->disengage ueber risk-service,
 * NUR wenn danach disengaged (auditiert). Nur wenn aktuell NICHT engaged.
 * Fail-Closed ohne DB: PRECONDITION_FAILED. Keine Secrets, kein Auto-Approve.
 */
import { TRPCError } from "@trpc/server";
import { desc, inArray } from "drizzle-orm";

import { agentEvents, agents, approvals } from "../drizzle/schema";
import { buildRiskAudit, summarizeDrill, validateDrillReason } from "../lib/risk-audit-logic";
import { getDb } from "./db";
import { disengageKillSwitch, engageKillSwitch, getKillSwitchStatus } from "./risk-service";

async function requireDb() {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Datenbank ist nicht konfiguriert. Risk Audit nicht verfuegbar.",
    });
  }
  return db;
}

const AUDIT_EVENT_TYPES = [
  "kill_switch_engaged",
  "kill_switch_disengaged",
  "kill_switch_drill",
  "approval_approved",
  "approval_rejected",
] as const;

export async function getRiskAudit() {
  const db = await requireDb();
  const [events, agentRows, approvalRows] = await Promise.all([
    db
      .select()
      .from(agentEvents)
      .where(inArray(agentEvents.eventType, [...AUDIT_EVENT_TYPES]))
      .orderBy(desc(agentEvents.createdAt), desc(agentEvents.id))
      .limit(500),
    db.select({ key: agents.key, status: agents.status }).from(agents),
    db.select({ status: approvals.status }).from(approvals),
  ]);
  const audit = buildRiskAudit({
    events: events.map((e) => ({
      eventType: e.eventType,
      agentKey: e.agentKey,
      actorOpenId: e.actorOpenId,
      createdAt: e.createdAt,
    })),
    approvals: approvalRows,
    agents: agentRows,
  });
  const lastDrill = events.find((e) => e.eventType === "kill_switch_drill");
  const drill = summarizeDrill({
    performed: Boolean(lastDrill),
    lastDrillAt: lastDrill?.createdAt ?? null,
  });
  return { ...audit, drill, generatedAt: new Date().toISOString() };
}


/**
 * Echter Kill-Switch-Drill: engage -> disengage via risk-service.
 * - Ohne DB: PRECONDITION_FAILED (Fail-Closed).
 * - Reason <3 Zeichen: BAD_REQUEST (kein Kill-Switch ohne Reason).
 * - Aktuell engaged: BAD_REQUEST (Drill nur aus nicht-engaged Zustand).
 * - Nur wenn danach disengaged (Status nicht aktiv), wird ein
 *   kill_switch_drill-Audit-Event geschrieben; sonst bleibt die
 *   engages/disengages-Historie in agent_events Auskunft.
 */
export async function runKillSwitchDrill(options: {
  reason: string;
  actorOpenId?: string;
}) {
  await requireDb();
  const validation = validateDrillReason(options.reason);
  if (!validation.ok) {
    throw new TRPCError({ code: "BAD_REQUEST", message: validation.error });
  }
  const reason = options.reason.trim().slice(0, 500);
  const before = await getKillSwitchStatus();
  if (before.killSwitch.active) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Kill-Switch bereits engaged. Drill nur aus nicht-engaged Zustand moeglich.",
    });
  }
  const engaged = await engageKillSwitch(`[Drill] ${reason}`, options.actorOpenId);
  const disengaged = await disengageKillSwitch(options.actorOpenId);
  const after = await getKillSwitchStatus();
  if (after.killSwitch.active) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Drill fehlgeschlagen: Kill-Switch nach Drill weiterhin engaged.",
    });
  }
  const db = await requireDb();
  await db.insert(agentEvents).values({
    agentKey: "risk",
    eventType: "kill_switch_drill",
    actorOpenId: options.actorOpenId ?? null,
    payload: {
      reason,
      engagedApplied: engaged.applied,
      disengagedApplied: disengaged.applied,
      verifiedDisengaged: true,
    },
  });
  const audit = await getRiskAudit();
  return {
    performed: true,
    reason,
    engagedApplied: engaged.applied,
    disengagedApplied: disengaged.applied,
    verifiedDisengaged: true,
    audit,
  };
}

