/**
 * CyberSarah OS v5 — Mission Builder, Persistenz (Etappe 2).
 * Reine Logik: lib/mission-builder-logic.ts. Fail-Closed ohne DATABASE_URL.
 */
import { TRPCError } from "@trpc/server";
import { desc, eq } from "drizzle-orm";

import { agentEvents, decisions, missions } from "../drizzle/schema";
import {
  MISSION_PHASES,
  buildMissionPlan,
  missionInputConfidence,
  missionProgress,
  nextMissionPhase,
  validateMissionInput,
  type MissionBuilderInput,
} from "../lib/mission-builder-logic";
import { getDb } from "./db";

function requireDb() {
  return getDb().then((db) => {
    if (!db) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Datenbank ist nicht konfiguriert. Missionsdaten nicht verfuegbar.",
      });
    }
    return db;
  });
}

/** Mission anlegen: Zeile (draft/governor) + mission_created-Event + proposed-Entscheidung. */
export async function createMission(input: MissionBuilderInput, actorOpenId?: string) {
  const db = await requireDb();
  const validation = validateMissionInput(input);
  if (!validation.ok) {
    throw new TRPCError({ code: "BAD_REQUEST", message: validation.error });
  }
  const plan = buildMissionPlan(input);
  const confidence = missionInputConfidence(input);
  const [mission] = await db
    .insert(missions)
    .values({
      goal: plan.goal,
      status: "draft",
      phase: "governor",
      ownerAgent: "governor",
      confidence: String(confidence),
      progressPct: 0,
      metadata: {
        plan,
        audience: plan.audience,
        offer: plan.offer,
        budgetCents: input.budgetCents ?? null,
        builderVersion: 1,
      },
    })
    .returning();
  if (!mission) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Mission konnte nicht angelegt werden." });
  }
  await db.insert(agentEvents).values({
    agentKey: "governor",
    missionId: mission.id,
    eventType: "mission_created",
    confidence: String(confidence),
    actorOpenId: actorOpenId ?? null,
    payload: { goal: plan.goal },
  });
  const rationale = [
    `Plan mit 4 Phasen (${plan.phases.map((s) => s.phase).join(" -> ")}).`,
    plan.phases.map((s) => `${s.phase}: ${s.objective}`).join(" "),
    plan.risks.length ? `Risiken: ${plan.risks.join(" ")}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  await db.insert(decisions).values({
    missionId: mission.id,
    agentKey: "governor",
    title: `Mission erstellen: ${plan.goal}`.slice(0, 220),
    rationale,
    confidence: String(confidence),
    status: "proposed",
    metadata: { builderVersion: 1, estimatedDurationDays: plan.estimatedDurationDays },
  });
  return mission;
}

export async function listMissions(limit = 50) {
  const db = await requireDb();
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit) || 50));
  return db.select().from(missions).orderBy(desc(missions.createdAt), desc(missions.id)).limit(safeLimit);
}

export async function getMission(id: number) {
  const db = await requireDb();
  const [mission] = await db.select().from(missions).where(eq(missions.id, id)).limit(1);
  if (!mission) throw new TRPCError({ code: "NOT_FOUND", message: `Mission ${id} nicht gefunden.` });
  const [events, missionDecisions] = await Promise.all([
    db
      .select()
      .from(agentEvents)
      .where(eq(agentEvents.missionId, id))
      .orderBy(desc(agentEvents.createdAt), desc(agentEvents.id))
      .limit(100),
    db
      .select()
      .from(decisions)
      .where(eq(decisions.missionId, id))
      .orderBy(desc(decisions.createdAt), desc(decisions.id)),
  ]);
  return { mission, events, decisions: missionDecisions };
}

/** Genau eine Phase weiter: governor->strategy->content->revenue->done. */
export async function advanceMission(id: number, actorOpenId?: string) {
  const db = await requireDb();
  const [mission] = await db.select().from(missions).where(eq(missions.id, id)).limit(1);
  if (!mission) throw new TRPCError({ code: "NOT_FOUND", message: `Mission ${id} nicht gefunden.` });
  if (mission.phase === "done") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Mission ist bereits abgeschlossen." });
  }
  const next = nextMissionPhase(mission.phase);
  if (!next) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Unbekannte Mission-Phase: ${mission.phase}` });
  }
  const from = mission.phase;
  // Index der neuen Phase = abgeschlossene Plan-Phasen (25/50/75/100 %).
  const progressPct = missionProgress(MISSION_PHASES.indexOf(next));
  const [updated] = await db
    .update(missions)
    .set({
      phase: next,
      ownerAgent: next,
      status: next === "done" ? "completed" : "active",
      progressPct,
      updatedAt: new Date(),
    })
    .where(eq(missions.id, id))
    .returning();
  if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: `Mission ${id} nicht gefunden.` });
  await db.insert(agentEvents).values({
    agentKey: next,
    missionId: id,
    eventType: "phase_advanced",
    confidence: mission.confidence,
    actorOpenId: actorOpenId ?? null,
    payload: { from, to: next },
  });
  return updated;
}

export type UpdateMissionProgressInput = { progressPct: number; confidence?: number };

/** progressPct (0..100) und optional confidence (0..1) aktualisieren. */
export async function updateMissionProgress(
  id: number,
  progressPctOrInput: number | UpdateMissionProgressInput,
  confidenceArg?: number,
) {
  const db = await requireDb();
  const isObj = typeof progressPctOrInput === "object";
  const progressPct = isObj ? progressPctOrInput.progressPct : (progressPctOrInput as number);
  const confidence = isObj ? progressPctOrInput.confidence : confidenceArg;
  if (!Number.isFinite(progressPct) || progressPct < 0 || progressPct > 100) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "progressPct muss zwischen 0 und 100 liegen." });
  }
  if (confidence != null && (!Number.isFinite(confidence) || confidence < 0 || confidence > 1)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "confidence muss zwischen 0 und 1 liegen." });
  }
  const [updated] = await db
    .update(missions)
    .set({
      progressPct: Math.round(progressPct),
      ...(confidence != null ? { confidence: String(confidence) } : {}),
      updatedAt: new Date(),
    })
    .where(eq(missions.id, id))
    .returning();
  if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: `Mission ${id} nicht gefunden.` });
  return updated;
}
