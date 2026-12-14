/**
 * CyberSarah OS v5 — Risk / Emergency Kill-Switch, reine Logik (Etappe 4).
 * KEINE DB-/Netzwerk-Calls. Der Switch ist aktiv, wenn der Risk-Agent
 * `blocked` ist. Engage: Risk -> blocked, alle anderen active/idle/paused
 * -> paused, completed -> idle. Disengage: Risk -> idle, paused -> idle.
 * Persistenz/Audit in server/risk-service.ts (agents + agent_events).
 */
import {
  GOVERNOR_AGENT_KEYS,
  type GovernorAgentKey,
  type GovernorState,
} from "./governor-logic";

export type KillSwitchState = {
  active: boolean;
  engagedAt: string | null;
  engagedBy: string | null;
  reason: string | null;
};

export type KillSwitchLastEvent = {
  eventType: string;
  actorOpenId?: string | null;
  payload?: Record<string, unknown> | null;
  createdAt?: string | Date | null;
} | null;

export function isKillSwitchActive(state: GovernorState): boolean {
  return state.risk.status === "blocked";
}

export function buildKillSwitchState(
  riskStatus: string,
  lastEvent: KillSwitchLastEvent,
): KillSwitchState {
  const active = riskStatus === "blocked";
  const engaged = lastEvent?.eventType === "kill_switch_engaged" ? lastEvent : null;
  const payload = (engaged?.payload ?? {}) as Record<string, unknown>;
  return {
    active,
    engagedAt: active && engaged?.createdAt ? new Date(engaged.createdAt).toISOString() : null,
    engagedBy: active && engaged?.actorOpenId ? String(engaged.actorOpenId) : null,
    reason: active && typeof payload.reason === "string" ? payload.reason : null,
  };
}

export function shouldBlockActions(state: KillSwitchState): boolean {
  return state.active;
}

export function blockAllActionsWhenEngaged(state: KillSwitchState): boolean {
  return state.active;
}

export type KillSwitchPlanStep = { agentKey: GovernorAgentKey; to: "idle" | "paused" | "blocked" };

export function planKillSwitchEngage(state: GovernorState): KillSwitchPlanStep[] {
  const plan: KillSwitchPlanStep[] = [];
  for (const key of GOVERNOR_AGENT_KEYS) {
    const current = state[key].status;
    if (key === "risk") {
      if (current !== "blocked") plan.push({ agentKey: key, to: "blocked" });
    } else if (current === "completed") {
      plan.push({ agentKey: key, to: "idle" });
    } else if (current === "active" || current === "idle") {
      plan.push({ agentKey: key, to: "paused" });
    }
  }
  return plan;
}

export function planKillSwitchDisengage(state: GovernorState): KillSwitchPlanStep[] {
  const plan: KillSwitchPlanStep[] = [];
  for (const key of GOVERNOR_AGENT_KEYS) {
    const current = state[key].status;
    if (key === "risk") {
      if (current !== "idle") plan.push({ agentKey: key, to: "idle" });
    } else if (current === "paused") {
      plan.push({ agentKey: key, to: "idle" });
    }
  }
  return plan;
}

export function validateKillSwitchReason(reason: string): { ok: true } | { ok: false; error: string } {
  const trimmed = reason.trim();
  if (trimmed.length < 3) return { ok: false, error: "Begruendung muss mindestens 3 Zeichen enthalten." };
  if (trimmed.length > 500) return { ok: false, error: "Begruendung darf maximal 500 Zeichen enthalten." };
  return { ok: true };
}

export type RiskSummary = {
  killSwitchActive: boolean;
  blockedAgents: GovernorAgentKey[];
  pausedAgents: GovernorAgentKey[];
  activeAgents: GovernorAgentKey[];
  ready: boolean;
};

export function summarizeRisk(state: GovernorState): RiskSummary {
  const blockedAgents = GOVERNOR_AGENT_KEYS.filter((key) => state[key].status === "blocked");
  const pausedAgents = GOVERNOR_AGENT_KEYS.filter((key) => state[key].status === "paused");
  const activeAgents = GOVERNOR_AGENT_KEYS.filter((key) => state[key].status === "active");
  return {
    killSwitchActive: isKillSwitchActive(state),
    blockedAgents,
    pausedAgents,
    activeAgents,
    ready: blockedAgents.length === 0,
  };
}

export type WatchdogIncidentLike = { status?: string; severity?: string };
export type WatchdogSummary = { total: number; open: number; critical: number };

export function summarizeWatchdog(incidents: readonly WatchdogIncidentLike[]): WatchdogSummary {
  return {
    total: incidents.length,
    open: incidents.filter((incident) => incident.status !== "acknowledged").length,
    critical: incidents.filter((incident) => String(incident.severity ?? "").toLowerCase() === "critical").length,
  };
}
