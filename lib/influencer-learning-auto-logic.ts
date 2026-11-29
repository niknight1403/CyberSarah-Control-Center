/**
 * Sprint 28 — Influencer Learning Loop Auto (reine Logik, kein DB-Zugriff).
 * Plant nur interne Gewichts-Experimente. KEIN externes Publishing, kein Auto-Approve.
 */
export type LearningDimension = "platform" | "pillar";
export type LearningExperiment = { personaId: string; dimension: LearningDimension; value: string; reason: string };
export type EvolutionLike = { personaId: string; observations: number; score: number; platformWeights?: Record<string, number>; pillarWeights?: Record<string, number>; nextExperiments?: Array<Partial<LearningExperiment>> };
export type LearningAutoPlan = { experiments: LearningExperiment[]; ready: boolean };
const isDimension = (d: unknown): d is LearningDimension => d === "platform" || d === "pillar";
export function validateLearningInput(input: Partial<LearningExperiment>): { valid: boolean; issues: string[] } {
  const issues: string[] = [];
  if (typeof input.personaId !== "string" || !input.personaId.trim() || input.personaId.length > 40) issues.push("personaId fehlt oder ist zu lang.");
  if (!isDimension(input.dimension)) issues.push("dimension muss 'platform' oder 'pillar' sein.");
  if (typeof input.value !== "string" || !input.value.trim()) issues.push("value fehlt.");
  if (typeof input.reason !== "string" || !input.reason.trim()) issues.push("reason fehlt.");
  return { valid: issues.length === 0, issues };
}
/** pendingExperiments: bereits ausstehende Experimente, die nicht doppelt vorgeschlagen werden. */
export function buildLearningAutoPlan(input: { evolutions: EvolutionLike[]; pendingExperiments?: LearningExperiment[] }): LearningAutoPlan {
  const seen = new Set((input.pendingExperiments ?? []).map((e) => `${e.personaId}:${e.dimension}:${e.value}`));
  const experiments: LearningExperiment[] = [];
  for (const e of input.evolutions ?? []) for (const x of e.nextExperiments ?? []) {
    const candidate = { personaId: e.personaId, dimension: x.dimension as LearningDimension, value: String(x.value ?? ""), reason: String(x.reason ?? "") };
    if (!validateLearningInput(candidate).valid) continue;
    const key = `${candidate.personaId}:${candidate.dimension}:${candidate.value}`;
    if (seen.has(key)) continue; seen.add(key); experiments.push(candidate);
  }
  return { experiments, ready: experiments.length > 0 };
}
export function summarizeLearningAuto(input: { evolutions: EvolutionLike[]; applied: number | LearningExperiment[] }): { personas: number; totalObservations: number; appliedExperiments: number } {
  const evolutions = input.evolutions ?? [];
  return { personas: new Set(evolutions.map((e) => e.personaId)).size, totalObservations: evolutions.reduce((s, e) => s + Math.max(0, Math.floor(e.observations || 0)), 0), appliedExperiments: Array.isArray(input.applied) ? input.applied.length : Math.max(0, Math.floor(input.applied || 0)) };
}
