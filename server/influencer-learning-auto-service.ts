/**
 * Sprint 28 — Influencer Learning Loop Auto.
 * Plant nur interne Gewichts-Experimente. KEIN externes Publishing,
 * kein Auto-Approve. Fail-closed ohne DB (refresh wirft aus growth-network).
 */
import { desc } from "drizzle-orm";
import { influencerLearningStates } from "../drizzle/schema";
import {
  buildLearningAutoPlan,
  summarizeLearningAuto,
  type EvolutionLike,
} from "../lib/influencer-learning-auto-logic";
import { refreshInfluencerLearning } from "./growth-network-service";
import { getDb } from "./db";

function parseExperiments(raw: unknown): EvolutionLike["nextExperiments"] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((x) => {
    if (!x || typeof x !== "object") return [];
    const r = x as Record<string, unknown>;
    return [{ dimension: r.dimension as never, value: String(r.value ?? ""), reason: String(r.reason ?? "") }];
  });
}
function toEvolution(row: typeof influencerLearningStates.$inferSelect): EvolutionLike {
  return {
    personaId: row.personaId,
    observations: row.observations,
    score: row.score,
    platformWeights: row.platformWeights,
    pillarWeights: row.pillarWeights,
    nextExperiments: parseExperiments(row.nextExperiments),
  };
}
export async function getLearningAutoPlan() {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfügbar.");
  const rows = await db.select().from(influencerLearningStates).orderBy(desc(influencerLearningStates.score)).limit(1000);
  const evolutions = rows.map(toEvolution);
  const plan = buildLearningAutoPlan({ evolutions });
  return {
    plan,
    summary: summarizeLearningAuto({ evolutions, applied: plan.experiments.length }),
    guardrails: "Nur interne Gewichts-Experimente; kein externes Publishing, kein Auto-Approve.",
  };
}
export async function refreshLearningAuto() {
  const { evolutions } = await refreshInfluencerLearning(); // wirft fail-closed ohne DB
  const plan = buildLearningAutoPlan({ evolutions });
  return {
    plan,
    summary: summarizeLearningAuto({ evolutions, applied: plan.experiments.length }),
    guardrails: "Refresh speichert nur Learning-States; kein externes Publishing, kein Auto-Approve.",
  };
}

