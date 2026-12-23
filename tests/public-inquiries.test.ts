import { describe, expect, it } from "vitest";
import {
  AI_INFLUENZA_INTRO_PACKAGE_LABELS,
  initialInterest,
  PUBLIC_INTERESTS,
  PUBLIC_PACKAGES,
  validIntroEmail,
} from "../lib/ai-influenza-intro-request-logic";
import { aiInfluenzaBookingMode } from "../lib/ai-influenza-team-logic";

describe("Öffentliche Paketwahl", () => {
  it("verwendet denselben Katalog für Karten und Anfrage", () => {
    expect(PUBLIC_PACKAGES).toEqual(["starter", "growth", "elite"]);
    expect(PUBLIC_INTERESTS).toEqual([...PUBLIC_PACKAGES, "unsure"]);
    expect(PUBLIC_PACKAGES.map(aiInfluenzaBookingMode)).toEqual([
      "checkout",
      "inquiry",
      "inquiry",
    ]);
    expect(AI_INFLUENZA_INTRO_PACKAGE_LABELS.growth).toBe("Growth-Pilot");
  });

  it("übernimmt nur sichtbare Pakete aus Links", () => {
    for (const id of PUBLIC_PACKAGES) expect(initialInterest(id)).toBe(id);
    for (const value of ["business", undefined, ["growth"], "unknown"]) {
      expect(initialInterest(value)).toBe("unsure");
    }
  });

  it("prüft die E-Mail-Adresse vor dem Absenden", () => {
    expect(validIntroEmail("  kontakt@example.org  ")).toBe(true);
    for (const value of [
      "@",
      "a@b",
      "a@@b.de",
      "a".repeat(250) + "@example.org",
    ]) {
      expect(validIntroEmail(value)).toBe(false);
    }
  });
});
