/**
 * Sprint 26 — Mission Analytics + Predictive Progress.
 * Liest nur missions/agent_events/agents, rechnet via lib. Fail-closed ohne DB.
 * Keine Auto-Approve-Entscheidungen, keine erfundenen Zahlen.
 */
import { desc, eq } from "drizzle-orm";
import { agentEvents, agents, missions } from "../drizzle/schema";
import {
  buildMissionAnalytics,
  predictMissionCompletion,
  validateMissionAnalyticsInput,
  type MissionEventLike,
  type MissionLike,
} from "../lib/mission-analytics-logic";
import { getDb } from "./db";

const DAY = 86_400_000;
const LIMIT = 1000;

function toMissionLike(row: typeof missions.$inferSelect): MissionLike {
  return {
    id: row.id,
    status: row.status,
    phase: row.phase,
    progressPct: row.progressPct,
    blocked: row.status === "blocked",
    updatedAt: row.updatedAt,
    createdAt: row.createdAt,
  };
}
function toEventLike(row: typeof agentEvents.$inferSelect): MissionEventLike {
  return { missionId: row.missionId, eventType: row.eventType, createdAt: row.createdAt };
}
export async function getMissionAnalytics(stalledDays = 7) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfügbar.");
  const [missionRows, eventRows, agentRows] = await Promise.all([
    db.select().from(missions).orderBy(desc(missions.updatedAt)).limit(LIMIT),
    db.select().from(agentEvents).orderBy(desc(agentEvents.createdAt)).limit(LIMIT),
    db.select().from(agents).orderBy(desc(agents.key)),
  ]);
  const missionsLike = missionRows.map(toMissionLike);
  const eventsLike = eventRows.map(toEventLike);
  const validation = validateMissionAnalyticsInput({ missions: missionsLike, events: eventsLike });
  if (!validation.valid) throw new Error(`Ungültige Missionsdaten: ${validation.issues.join("; ")}`);
  const analytics = buildMissionAnalytics({ missions: missionsLike, events: eventsLike, stalledDays });
  return {
    analytics,
    agentStatus: agentRows.map((a) => ({ key: a.key, status: a.status, name: a.name })),
    guardrails: "Nur lesend; keine Freigaben, kein Auto-Approve, keine erfundenen Zahlen.",
  };
}
export async function predictMission(missionId: number) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfügbar.");
  const [row] = await db.select().from(missions).where(eq(missions.id, missionId)).limit(1);
  if (!row) throw new Error("Mission nicht gefunden.");
  const events = await db.select().from(agentEvents).where(eq(agentEvents.missionId, missionId)).limit(LIMIT);
  const now = Date.now();
  const created = row.createdAt?.getTime() ?? now;
  const ageDays = Math.max(0, (now - created) / DAY);
  const eventsPerDay = ageDays > 0 ? events.length / ageDays : events.length;
  return predictMissionCompletion({ phase: row.phase, progressPct: row.progressPct, ageDays, eventsPerDay });
}

