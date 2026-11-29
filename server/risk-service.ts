/**
 * CyberSarah OS v5 — Risk / Emergency Kill-Switch, Persistenz (Etappe 4).
 * Der Switch lebt in der agents-Tabelle (Risk = blocked) + agent_events
 * als Audit-Ledger. Engage pausiert alle anderen Agenten, Disengage
 * setzt sie auf idle zurueck. Watchdog listIncidents() wird nur lesend
 * genutzt (file-basiert, laeuft ohne DB). Fail-Closed ohne DB fuer den
 * Kill-Switch-Teil: PRECONDITION_FAILED, keine erfundenen Zustaende.
 */
import { TRPCError } from "@trpc/server";
import { desc, inArray } from "drizzle-orm";

import { agentEvents } from "../drizzle/schema";
import {
  buildKillSwitchState,
  planKillSwitchDisengage,
  planKillSwitchEngage,
  summarizeRisk,
  summarizeWatchdog,
  validateKillSwitchReason,
  type KillSwitchState,
} from "../lib/risk-kill-switch-logic";
import { buildGovernorState, isGovernorAgentKey } from "../lib/governor-logic";
import { getDb } from "./db";
import { listGovernorAgents, transitionGovernorAgent } from "./governor-service";
import { listIncidents } from "./self-healing";

async function requireDb() {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Datenbank ist nicht konfiguriert. Kill-Switch nicht verfuegbar.",
    });
  }
  return db;
}

async function currentGovernorState() {
  const agentList = await listGovernorAgents();
  return buildGovernorState(
    agentList.map((agent) => ({ key: agent.key, status: agent.status, confidence: agent.confidence })),
  );
}

export async function getKillSwitchStatus(): Promise<{
  killSwitch: KillSwitchState;
  summary: ReturnType<typeof summarizeRisk>;
  generatedAt: string;
}> {
  const db = await requireDb();
  const state = await currentGovernorState();
  const [lastEvent] = await db
    .select()
    .from(agentEvents)
    .where(inArray(agentEvents.eventType, ["kill_switch_engaged", "kill_switch_disengaged"]))
    .orderBy(desc(agentEvents.createdAt), desc(agentEvents.id))
    .limit(1);
  return {
    killSwitch: buildKillSwitchState(state.risk.status, lastEvent ?? null),
    summary: summarizeRisk(state),
    generatedAt: new Date().toISOString(),
  };
}

type KillSwitchEventType = "kill_switch_engaged" | "kill_switch_disengaged";

async function applyPlan(
  plan: readonly { agentKey: string; to: "idle" | "paused" | "blocked" }[],
  eventType: KillSwitchEventType,
  actorOpenId: string | undefined,
  payload: Record<string, unknown>,
) {
  const applied: string[] = [];
  for (const step of plan) {
    if (!isGovernorAgentKey(step.agentKey)) continue;
    await transitionGovernorAgent({
      agentKey: step.agentKey,
      to: step.to,
      reason: eventType,
      actorOpenId,
    });
    applied.push(step.agentKey);
  }
  const db = await requireDb();
  await db.insert(agentEvents).values({
    agentKey: "risk",
    eventType,
    actorOpenId: actorOpenId ?? null,
    payload: { ...payload, applied },
  });
  return applied;
}

export async function engageKillSwitch(reason: string, actorOpenId?: string) {
  const validation = validateKillSwitchReason(reason);
  if (!validation.ok) throw new TRPCError({ code: "BAD_REQUEST", message: validation.error });
  const state = await currentGovernorState();
  const plan = planKillSwitchEngage(state);
  const applied = await applyPlan(plan, "kill_switch_engaged", actorOpenId, {
    reason: reason.trim().slice(0, 500),
  });
  return { engaged: true, applied, status: await getKillSwitchStatus() };
}

export async function disengageKillSwitch(actorOpenId?: string) {
  const state = await currentGovernorState();
  const plan = planKillSwitchDisengage(state);
  const applied = await applyPlan(plan, "kill_switch_disengaged", actorOpenId, {});
  return { engaged: false, applied, status: await getKillSwitchStatus() };
}

/**
 * Watchdog-Self-Healing lesend: Incidents aus server/self-healing.ts
 * (file-basiert, unabhaengig von DATABASE_URL) + Counts. Kein Schreiben.
 */
export async function getWatchdogStatus() {
  const incidents = await listIncidents(50);
  return {
    incidents,
    summary: summarizeWatchdog(incidents),
    generatedAt: new Date().toISOString(),
  };
}

export async function getRiskGovernorSummary() {
  const status = await getKillSwitchStatus();
  return { ...status, agents: await listGovernorAgents() };
}

