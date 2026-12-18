import { describe, expect, it } from "vitest";

import {
  INFLUENCER_PERSONAS,
  buildInfluencerPrompt,
  getInfluencerPersona,
  validateInfluencerInput,
} from "@/lib/influencer-persona-logic";

describe("influencer persona logic", () => {
  it("contains eight transparent AI personas", () => {
    expect(INFLUENCER_PERSONAS).toHaveLength(8);
    expect(new Set(INFLUENCER_PERSONAS.map((persona) => persona.id)).size).toBe(8);
    expect(INFLUENCER_PERSONAS.map((persona) => persona.name)).toEqual([
      "Nova", "Mira", "Juno", "Lina", "Kaya", "Zara", "Jules", "Nika",
    ]);
  });

  it("builds a persona-specific prompt for every persona", () => {
    for (const persona of INFLUENCER_PERSONAS) {
      const prompt = buildInfluencerPrompt(persona, "KI für kleine Teams", "linkedin");
      expect(prompt).toContain(`Du bist ${persona.name}`);
      expect(prompt).toContain(persona.niche);
      expect(prompt).toContain("KI für kleine Teams");
      expect(prompt).toContain("LinkedIn");
      expect(prompt).toContain(persona.disclosure);
      expect(prompt).toContain("kommerzielle Verbindung");
      expect(persona.audience.length).toBeGreaterThan(10);
    }
  });

  it("validates topics and resolves personas", () => {
    expect(getInfluencerPersona("kaya")?.niche).toBe("Finanzbildung");
    expect(getInfluencerPersona("jules")?.mission).toContain("belegte Eigenschaften");
    expect(getInfluencerPersona("nika")?.mission).toContain("offenlassen");
    expect(validateInfluencerInput("  Testthema  ")).toBe("Testthema");
    expect(() => validateInfluencerInput("x")).toThrow();
  });
});
