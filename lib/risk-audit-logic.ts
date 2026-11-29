/**
 * CyberSarah OS v5 — Risk Audit, reine Logik (keine DB, kein I/O).
 * Zaehlt Kill-Switch- und Approval-Events aus agent_events, kein
 * Auto-Approve, keine erfundenen Zahlen. Drill braucht Reason (min 3).
 */

export type RiskAuditEventLike = {
  eventType: string;
  agentKey?: string | null;
  actorOpenId?: string | null;
  createdAt?: string | Date | null;
};

export type RiskAuditAgentLike = { key: string; status: string };
export type RiskAuditApprovalLike = { status: string };

export type RiskAuditInput = {
  events: readonly RiskAuditEventLike[];
  approvals?: readonly RiskAuditApprovalLike[];
  agents: readonly RiskAuditAgentLike[];
};

export type RiskAuditTrailEntry = {
  eventType: string;
  agentKey: string | null;
  actorOpenId: string | null;
  createdAt: string | null;
};

export type RiskAuditReport = {
  killSwitchEngagements: number;
  disengagements: number;
  approvedCount: number;
  rejectedCount: number;
  blockedAgents: string[];
  auditTrail: RiskAuditTrailEntry[];
};

export function validateDrillReason(
  reason: string,
): { ok: true } | { ok: false; error: string } {
  const trimmed = reason.trim();
  if (trimmed.length < 3) {
    return { ok: false, error: "Drill-Reason muss mindestens 3 Zeichen enthalten." };
  }
  if (trimmed.length > 500) {
    return { ok: false, error: "Drill-Reason darf maximal 500 Zeichen enthalten." };
  }
  return { ok: true };
}

/** Drill-Intervall: naechster Drill faellig nach 14 Tagen. Reine Ableitung. */
export const DRILL_INTERVAL_DAYS = 14;

export function summarizeDrill(drill: {
  performed: boolean;
  lastDrillAt?: string | Date | null;
  now?: string | Date;
}): { performed: boolean; lastDrillAt: string | null; nextDrillDueDays: number } {
  const last = drill.lastDrillAt ? new Date(drill.lastDrillAt) : null;
  if (!drill.performed || !last || Number.isNaN(last.getTime())) {
    return { performed: false, lastDrillAt: null, nextDrillDueDays: DRILL_INTERVAL_DAYS };
  }
  const now = drill.now ? new Date(drill.now) : new Date();
  const elapsedDays = Math.floor((now.getTime() - last.getTime()) / 86_400_000);
  return {
    performed: true,
    lastDrillAt: last.toISOString(),
    nextDrillDueDays: Math.max(0, DRILL_INTERVAL_DAYS - elapsedDays),
  };
}


/**
 * Baut den Audit-Report aus realen Events/Agents/Approvals.
 * - killSwitchEngagements: Events kill_switch_engaged
 * - disengagements: Events kill_switch_disengaged
 * - approved/rejected: Events approval_approved/approval_rejected,
 *   plus approvals-Status approved/rejected als Quelle.
 * - blockedAgents: Keys von Agenten mit Status blocked.
 * - auditTrail: chronologisch sortierte Kill-/Approval-Events.
 */
export function buildRiskAudit(input: RiskAuditInput): RiskAuditReport {
  const events = input.events;
  const approvals = input.approvals ?? [];
  const killEvents = events.filter(
    (e) => e.eventType === "kill_switch_engaged" || e.eventType === "kill_switch_disengaged",
  );
  const approvalEvents = events.filter(
    (e) => e.eventType === "approval_approved" || e.eventType === "approval_rejected",
  );
  const engaged = killEvents.filter((e) => e.eventType === "kill_switch_engaged").length;
  const disengaged = killEvents.filter((e) => e.eventType === "kill_switch_disengaged").length;
  const approvedFromEvents = approvalEvents.filter((e) => e.eventType === "approval_approved").length;
  const rejectedFromEvents = approvalEvents.filter((e) => e.eventType === "approval_rejected").length;
  const approvedFromRows = approvals.filter((a) => a.status === "approved").length;
  const rejectedFromRows = approvals.filter((a) => a.status === "rejected").length;
  const auditTrail: RiskAuditTrailEntry[] = [...killEvents, ...approvalEvents]
    .map((e) => ({
      eventType: e.eventType,
      agentKey: e.agentKey ?? null,
      actorOpenId: e.actorOpenId ?? null,
      createdAt: e.createdAt ? new Date(e.createdAt).toISOString() : null,
    }))
    .sort((a, b) => String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")));
  return {
    killSwitchEngagements: engaged,
    disengagements: disengaged,
    approvedCount: approvedFromEvents + approvedFromRows,
    rejectedCount: rejectedFromEvents + rejectedFromRows,
    blockedAgents: input.agents.filter((a) => a.status === "blocked").map((a) => a.key),
    auditTrail,
  };
}

