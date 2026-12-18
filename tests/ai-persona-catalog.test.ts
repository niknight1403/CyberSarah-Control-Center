import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AI_PERSONA_IDS, AI_PERSONAS, getAiPersonaId, personaCheckoutAttribution, summarizePersonaSales } from "../lib/ai-persona-catalog";
import { mapUrlPathToWebFile } from "../lib/static-web-logic";

describe("persona catalog", () => {
  it("serves three actual no-login downloads, with intentional sales links and no trackers", () => {
    const page = readFileSync("public/persona-studio.html", "utf8");
    expect(mapUrlPathToWebFile("/persona-studio")).toBe("persona-studio.html");
    expect(page).not.toMatch(/<script|<iframe|<form|pixel/i);
    const downloads = [...page.matchAll(/download href="([^"]+)"/g)];
    expect(downloads).toHaveLength(3);
    for (const found of downloads) {
      expect(found[1]).toMatch(/^\/persona-kits\/[a-z-]+\.md$/);
      expect(mapUrlPathToWebFile(found[1]!)).toBe(found[1]!.slice(1));
      expect(readFileSync("public" + found[1], "utf8").length).toBeGreaterThan(900);
    }
    for (const id of AI_PERSONA_IDS) expect(page).toContain(`/ai-influenza?persona=${id}`);
  });

  it("influences neither purchase tier nor price and accepts no arbitrary tracking label", () => {
    expect(getAiPersonaId(["mira", "jules"])).toBeNull();
    expect(getAiPersonaId("buyer@example.invalid")).toBeNull();
    for (const id of AI_PERSONA_IDS) expect(personaCheckoutAttribution(id, AI_PERSONAS[id].packageId)).toBe(id);
    expect(personaCheckoutAttribution("nova", "starter")).toBeNull();
    expect(personaCheckoutAttribution("zara", "growth")).toBeNull();
    expect(personaCheckoutAttribution("mira", "starter")).toBeNull();
    expect(personaCheckoutAttribution("jules", "elite")).toBeNull();
  });

  it("reports starts separately from paid and refuses phantom amounts", () => {
    const data = summarizePersonaSales([
      { persona: "mira", checkoutStarts: "8", paidCheckouts: "1", paidCents: "99900" },
      { persona: "jules", checkoutStarts: "12", paidCheckouts: 0, paidCents: 500000 },
      { persona: "unknown", checkoutStarts: 50, paidCheckouts: 9, paidCents: 999999 },
    ]);
    expect(data[0]).toMatchObject({ checkoutStarts: 8, paidCheckouts: 1, paidCents: 99900 });
    expect(data[1]).toMatchObject({ checkoutStarts: 12, paidCheckouts: 0, paidCents: 0 });
    expect(data).toHaveLength(3);
  });
});
