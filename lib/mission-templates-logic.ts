/**
 * Sprint 16 — Mission Templates, reine Logik. Keine DB-/Netz-Calls,
 * keine erfundenen Prognosen. Fortschritt wiederverwendet
 * nextMissionPhase aus mission-builder-logic (identische Reihenfolge).
 */
import {
  buildMissionPlan,
  missionInputConfidence,
  nextMissionPhase,
  validateMissionInput,
  type MissionBuilderInput,
  type MissionPhase,
} from "./mission-builder-logic";

export type MissionTemplateKey = "growth" | "content" | "revenue" | "launch";
export type MissionTemplate = {
  key: MissionTemplateKey; label: string; goalTemplate: string;
  audience: string; offer: string; phases: string[]; confidence: number;
};
export const MISSION_TEMPLATES: Record<MissionTemplateKey, MissionTemplate> = {
  growth: { key: "growth", label: "Wachstum", goalTemplate: "Nachhaltiges Wachstum im Kanal {channel} aufbauen", audience: "Interessierte der Zielgruppe", offer: "Kostenloser Lead-Magnet", phases: ["governor", "strategy", "content", "revenue"], confidence: 0.6 },
  content: { key: "content", label: "Content", goalTemplate: "Regelmaessige Content-Serie zu {topic} etablieren", audience: "Community des Themas", offer: "Content-Serie mit CTA", phases: ["governor", "strategy", "content", "revenue"], confidence: 0.6 },
  revenue: { key: "revenue", label: "Revenue", goalTemplate: "Umsatz mit Angebot {offer} messbar steigern", audience: "Kaufbereite Zielgruppe", offer: "Kernangebot", phases: ["governor", "strategy", "content", "revenue"], confidence: 0.6 },
  launch: { key: "launch", label: "Launch", goalTemplate: "Produkt {offer} gestaffelt launchen", audience: "Warteliste und Interessierte", offer: "Launch-Angebot", phases: ["governor", "strategy", "content", "revenue"], confidence: 0.6 },
};
export function isMissionTemplateKey(v: string): v is MissionTemplateKey {
  return v in MISSION_TEMPLATES;
}
export type TemplateOverrides = { goal?: string; audience?: string; offer?: string; budgetCents?: number };
export type BuiltMission = MissionBuilderInput & { templateKey: MissionTemplateKey; plan: ReturnType<typeof buildMissionPlan>; confidence: number };
export function validateTemplateInput(input: { templateKey: string } & TemplateOverrides): { ok: true } | { ok: false; error: string } {
  if (!input || typeof input !== "object") return { ok: false, error: "Template-Input fehlt." };
  if (!isMissionTemplateKey(String(input.templateKey))) return { ok: false, error: "Unbekanntes Mission-Template." };
  return validateMissionInput({ goal: input.goal ?? MISSION_TEMPLATES[input.templateKey as MissionTemplateKey].goalTemplate, audience: input.audience, offer: input.offer, budgetCents: input.budgetCents });
}
export function buildMissionFromTemplate(key: string, overrides: TemplateOverrides = {}): BuiltMission {
  if (!isMissionTemplateKey(key)) throw new Error("Unbekanntes Mission-Template.");
  const t = MISSION_TEMPLATES[key];
  const input: MissionBuilderInput = {
    goal: (overrides.goal?.trim() || t.goalTemplate).trim(),
    audience: (overrides.audience?.trim() || t.audience).trim(),
    offer: (overrides.offer?.trim() || t.offer).trim(),
    budgetCents: overrides.budgetCents,
  };
  const v = validateMissionInput(input);
  if (!v.ok) throw new Error(v.error);
  return { ...input, templateKey: key, plan: buildMissionPlan(input), confidence: missionInputConfidence(input) };
}
export function progressMissionPhase(current: string): MissionPhase | null {
  return nextMissionPhase(current);
}
