/** Public editorial catalog. No purchaser data, external IDs or delegated actions. */
export const AI_PERSONA_IDS = ["mira", "jules", "nika"] as const;
export type AiPersonaId = (typeof AI_PERSONA_IDS)[number];

export const AI_PERSONAS = {
  mira: { name: "Mira", format: "Produkt-Erklärclips", packageId: "growth" },
  jules: { name: "Jules", format: "Bildserien und Karussells", packageId: "starter" },
  nika: { name: "Nika", format: "FAQ und Kaufberatung", packageId: "starter" },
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
