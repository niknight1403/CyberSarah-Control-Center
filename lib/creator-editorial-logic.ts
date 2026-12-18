import { INFLUENCER_PERSONAS, type InfluencerPersonaId } from "./influencer-persona-logic";
import { scoreCampaignFit, type InfluencerGoal } from "./influencer-reach-logic";

export const EDITORIAL_ROLES = [
  { intent: "reach", platform: "tiktok", goal: "aufmerksamkeit", metric: "Wiedergabezeit" },
  { intent: "affinity", platform: "instagram", goal: "wachstum", metric: "Speicherungen und inhaltliche Rückfragen" },
  { intent: "conversion", platform: "linkedin", goal: "umsatz", metric: "Qualifizierte Anfragen und belegte Käufe" },
] as const satisfies readonly { intent: string; platform: "tiktok"|"instagram"|"linkedin"; goal: InfluencerGoal; metric: string }[];

export function assignEditorialRoles(title: string, names = INFLUENCER_PERSONAS.map(p => p.id)) {
  const clean = title.trim();
  if (clean.length < 3 || clean.length > 220) return [];
  const available = new Set<InfluencerPersonaId>(names);
  return EDITORIAL_ROLES.flatMap(role => {
    const ranked = [...available].map(id => ({
      id, score: scoreCampaignFit(id, role.platform, clean, role.goal),
    })).sort((a,b) => b.score - a.score || a.id.localeCompare(b.id));
    const selected = ranked[0];
    if (!selected) return [];
    available.delete(selected.id);
    return [{ ...role, personaId: selected.id }];
  });
}
