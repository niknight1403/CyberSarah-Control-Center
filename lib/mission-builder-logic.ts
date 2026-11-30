/**
 * CyberSarah OS v5 — Mission Builder, reine Logik (Etappe 2).
 *
 * Dieses Modul enthaelt KEINE Datenbank- oder Netzwerk-Calls und ruft
 * bewusst NICHT die LLM-basierte oneClickBusiness-Logik auf: Der Plan
 * wird deterministisch aus dem Input abgeleitet (kein Random, keine
 * erfundenen Umsatz-/Reichweitenzahlen). Persistenz: server/mission-service.ts,
 * Endpunkte: server/mission-router.ts.
 */
import { clampConfidence } from "./governor-logic";

/** Phasen einer Mission in Reihenfolge; `done` ist der Endzustand. */
export const MISSION_PHASES = ["governor", "strategy", "content", "revenue", "done"] as const;
export type MissionPhase = (typeof MISSION_PHASES)[number];

/** Die vier Arbeitsphasen eines Plans (`done` ist kein Plan-Schritt). */
export const MISSION_PLAN_PHASES = ["governor", "strategy", "content", "revenue"] as const;
export type MissionPlanPhase = (typeof MISSION_PLAN_PHASES)[number];

export function isMissionPhase(value: string): value is MissionPhase {
  return (MISSION_PHASES as readonly string[]).includes(value);
}

export type MissionBuilderInput = {
  /** Das Missionsziel (mind. 5 Zeichen). */
  goal: string;
  audience?: string;
  offer?: string;
  budgetCents?: number;
};

export type MissionPlanPhaseStep = {
  phase: MissionPlanPhase;
  agentKey: MissionPlanPhase;
  objective: string;
  deliverable: string;
  confidence: number;
};

export type MissionPlan = {
  goal: string;
  audience: string | null;
  offer: string | null;
  phases: MissionPlanPhaseStep[];
  estimatedDurationDays: number;
  risks: string[];
};

export type MissionValidationResult = { ok: true } | { ok: false; error: string };

/** Prueft den Builder-Input; gibt bei Fehlern eine deutsche Meldung zurueck. */
export function validateMissionInput(input: MissionBuilderInput): MissionValidationResult {
  if (!input || typeof input !== "object") return { ok: false, error: "Mission-Input fehlt." };
  const goal = typeof input.goal === "string" ? input.goal.trim() : "";
  if (goal.length < 5) return { ok: false, error: "Das Ziel muss mindestens 5 Zeichen lang sein." };
  if (goal.length > 500) return { ok: false, error: "Das Ziel darf hoechstens 500 Zeichen lang sein." };
  if (input.audience != null && (typeof input.audience !== "string" || input.audience.trim().length > 500)) {
    return { ok: false, error: "Die Zielgruppe darf hoechstens 500 Zeichen lang sein." };
  }
  if (input.offer != null && (typeof input.offer !== "string" || input.offer.trim().length > 500)) {
    return { ok: false, error: "Das Angebot darf hoechstens 500 Zeichen lang sein." };
  }
  if (input.budgetCents != null && (!Number.isInteger(input.budgetCents) || input.budgetCents < 0)) {
    return { ok: false, error: "Das Budget muss eine ganze Zahl in Cent >= 0 sein." };
  }
  return { ok: true };
}

/** Gesamt-Confidence deterministisch aus Vollstaendigkeit des Inputs, [0,1]. */
export function missionInputConfidence(input: MissionBuilderInput): number {
  const goal = input.goal.trim();
  let confidence = 0.3;
  if (goal.length >= 20) confidence += 0.1;
  if (input.audience?.trim()) confidence += 0.2;
  if (input.offer?.trim()) confidence += 0.2;
  if (typeof input.budgetCents === "number" && input.budgetCents > 0) confidence += 0.2;
  return clampConfidence(confidence);
}

const PHASE_DETAILS: Record<MissionPlanPhase, { objective: string; deliverable: string }> = {
  governor: { objective: "Mission zerlegen, Prioritaeten setzen und Verantwortlichkeiten zuweisen.", deliverable: "Missions-Briefing mit Phasenplan" },
  strategy: { objective: "Ziel in ausfuehrbare Strategie, Kanaele und Meilensteine uebersetzen.", deliverable: "Strategie mit Meilensteinen" },
  content: { objective: "Inhalte und Entwuerfe gemaess Strategie erstellen (Veroeffentlichung nur mit menschlicher Freigabe).", deliverable: "Content-Plan mit Entwuerfen" },
  revenue: { objective: "Funnel und Monetarisierung planen und Ergebnisse messen.", deliverable: "Revenue-Plan mit Messgroessen" },
};

/** Deterministischer 4-Phasen-Plan (governor->strategy->content->revenue), ohne erfundene Prognosen. */
export function buildMissionPlan(input: MissionBuilderInput): MissionPlan {
  const goal = input.goal.trim();
  const audience = input.audience?.trim() ? input.audience.trim() : null;
  const offer = input.offer?.trim() ? input.offer.trim() : null;
  const overall = missionInputConfidence({ goal, audience: audience ?? undefined, offer: offer ?? undefined, budgetCents: input.budgetCents });
  const phases: MissionPlanPhaseStep[] = MISSION_PLAN_PHASES.map((phase, index) => ({
    phase,
    agentKey: phase,
    objective: PHASE_DETAILS[phase].objective,
    deliverable: PHASE_DETAILS[phase].deliverable,
    confidence: clampConfidence(overall - index * 0.05),
  }));
  const hasBudget = typeof input.budgetCents === "number" && input.budgetCents > 0;
  const missingCount = [audience, offer, hasBudget ? "budget" : null].filter((v) => !v).length;
  const risks: string[] = [];
  if (!audience) risks.push("Keine Zielgruppe definiert — Strategie bleibt generisch.");
  if (!offer) risks.push("Kein Angebot definiert — Monetarisierung nicht planbar.");
  if (!hasBudget) risks.push("Kein Budget hinterlegt — Umfang der Ausfuehrung unklar.");
  risks.push("Keine Umsatz- oder Reichweitenprognose ohne valide Daten.");
  return { goal, audience, offer, phases, estimatedDurationDays: 14 + missingCount * 2, risks };
}

/** Naechste Phase entlang MISSION_PHASES oder null am Ende / bei unbekannter Phase. */
export function nextMissionPhase(current: string): MissionPhase | null {
  const index = (MISSION_PHASES as readonly string[]).indexOf(current);
  return index === -1 || index >= MISSION_PHASES.length - 1 ? null : MISSION_PHASES[index + 1];
}

/** Fortschritt in Prozent aus abgeschlossenen Plan-Phasen (0..4). */
export function missionProgress(phasesCompleted: number): number {
  if (!Number.isFinite(phasesCompleted)) return 0;
  const completed = Math.max(0, Math.min(MISSION_PLAN_PHASES.length, Math.floor(phasesCompleted)));
  return (completed / MISSION_PLAN_PHASES.length) * 100;
}

export function clampProgressPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export type MissionProgressSummaryInput = { phase: string; progressPct: number; status: string };
export type MissionProgressSummary = {
  phase: string; status: string; progressPct: number;
  phasesCompleted: number; totalPhases: number; remainingPhases: number;
  nextPhase: MissionPhase | null; isComplete: boolean;
};

/** Kompakte Fortschritts-Zusammenfassung fuer UI-/API-Anzeige. */
export function buildMissionProgressSummary(input: MissionProgressSummaryInput): MissionProgressSummary {
  const phase: MissionPhase = isMissionPhase(input.phase) ? input.phase : "governor";
  const progressPct = clampProgressPct(input.progressPct);
  const isComplete = phase === "done" || progressPct >= 100;
  const phasesCompleted = isComplete ? MISSION_PLAN_PHASES.length : Math.round((progressPct / 100) * MISSION_PLAN_PHASES.length);
  return {
    phase, status: input.status,
    progressPct: isComplete ? 100 : progressPct,
    phasesCompleted, totalPhases: MISSION_PLAN_PHASES.length,
    remainingPhases: MISSION_PLAN_PHASES.length - phasesCompleted,
    nextPhase: nextMissionPhase(phase), isComplete,
  };
}
