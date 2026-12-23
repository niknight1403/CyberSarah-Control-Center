import { injectOffersHead } from "../scripts/inject-web-head.mjs";
import { readFileSync } from "node:fs";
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

it("liefert eine eigene Angebotsvorschau ohne den kostenlosen App-Tarif", () => {
  const html = injectOffersHead("<html><head><title>Test</title></head><body></body></html>");
  expect(html).toContain('rel="canonical" href="https://cybersarah-control-center-hmlc.onrender.com/ai-influenza"');
  expect(html).toContain("Social-Media-Pakete");
  expect(html).not.toContain('"price":"0"');
  expect(injectOffersHead(html)).toBe(html);
  const plan = readFileSync("public/content-plan-cafe.html", "utf8");
  expect(plan).toContain("/ai-influenza?topic=cafe&amp;interest=starter");
  expect(plan.match(/<article>/g)).toHaveLength(3);
});
