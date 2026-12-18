/** Public editorial catalog. No purchaser data, external IDs or delegated actions. */
import { getInfluencerPersona, type InfluencerPersonaId } from "./influencer-persona-logic";

// Only these editorial personas currently have an approved checkout mapping.
export const AI_PERSONA_IDS = ["mira", "jules", "nika"] as const satisfies readonly InfluencerPersonaId[];
export type AiPersonaId = (typeof AI_PERSONA_IDS)[number];

export const AI_PERSONAS = {
  mira: { name: getInfluencerPersona("mira")!.name, format: "Produkt-Erklärclips", packageId: "growth" },
  jules: { name: getInfluencerPersona("jules")!.name, format: "Bildserien und Karussells", packageId: "starter" },
  nika: { name: getInfluencerPersona("nika")!.name, format: "FAQ und Kaufberatung", packageId: "starter" },
} as const satisfies Record<AiPersonaId, { name: string; format: string; packageId: "starter" | "growth" }>;

export function getAiPersonaId(value: unknown): AiPersonaId | null {
  return typeof value === "string" && (AI_PERSONA_IDS as readonly string[]).includes(value)
    ? value as AiPersonaId : null;
}

/** A campaign label is attributed only to its own offer, never allowed to set price. */
export function personaCheckoutAttribution(value: unknown, packageId: unknown): AiPersonaId | null {
  const id = getAiPersonaId(value);
  return id && AI_PERSONAS[id].packageId === packageId ? id : null;
}

export function summarizePersonaSales(rows: readonly {
  persona: unknown;
  checkoutStarts: unknown;
  paidCheckouts: unknown;
  paidCents: unknown;
}[]) {
  const count = (value: unknown) => {
    if (typeof value !== "number" && (typeof value !== "string" || !/^\d+$/.test(value))) return 0;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
  };
  return AI_PERSONA_IDS.map((id) => {
    const row = rows.find((candidate) => candidate.persona === id);
    const paidCheckouts = count(row?.paidCheckouts);
    return {
      id, name: AI_PERSONAS[id].name,
      checkoutStarts: count(row?.checkoutStarts),
      paidCheckouts,
      paidCents: paidCheckouts ? count(row?.paidCents) : 0,
    };
  });
}
