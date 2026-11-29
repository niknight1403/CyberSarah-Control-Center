/**
 * Sprint 16 — Mission Templates, Persistenz. Nutzt mission-service
 * (createMission/advanceMission). Fail-Closed ohne DATABASE_URL.
 */
import { TRPCError } from "@trpc/server";
import { desc } from "drizzle-orm";
import { missions } from "../drizzle/schema";
import { MISSION_TEMPLATES, buildMissionFromTemplate, validateTemplateInput, type MissionTemplateKey } from "../lib/mission-templates-logic";
import { advanceMission, createMission } from "./mission-service";
import { getDb } from "./db";

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Datenbank ist nicht konfiguriert. Missionsdaten nicht verfuegbar." });
  return db;
}
export function listMissionTemplates() {
  return Object.values(MISSION_TEMPLATES);
}
export async function createMissionFromTemplate(input: { templateKey: MissionTemplateKey; goal?: string; audience?: string; offer?: string; actorOpenId?: string }) {
  const v = validateTemplateInput(input);
  if (!v.ok) throw new TRPCError({ code: "BAD_REQUEST", message: v.error });
  const built = buildMissionFromTemplate(input.templateKey, input);
  return createMission({ goal: built.goal, audience: built.audience, offer: built.offer }, input.actorOpenId);
}
export async function advanceMissionProgress(id: number, actorOpenId?: string) {
  return advanceMission(id, actorOpenId);
}
export async function listMissionProgress(limit = 50) {
  const db = await requireDb();
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit) || 50));
  const rows = await db.select().from(missions).orderBy(desc(missions.createdAt), desc(missions.id)).limit(safeLimit);
  return rows.map((m) => ({ id: m.id, goal: m.goal, status: m.status, phase: m.phase, progressPct: m.progressPct, ownerAgent: m.ownerAgent, createdAt: m.createdAt, updatedAt: m.updatedAt }));
}