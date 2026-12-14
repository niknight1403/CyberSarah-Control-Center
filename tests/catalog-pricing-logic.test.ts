/**
 * Catalog Pricing (Sprint 24): reine Logik + Fail-Closed des Service.
 * Ohne DATABASE_URL muss der Service ehrlich PRECONDITION_FAILED melden.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildAffiliateSyncPlan,
  proposePrice,
  validatePricingInput,
} from "../lib/catalog-pricing-logic";
import { proposeCatalogPrices, syncAffiliateCatalog } from "../server/catalog-pricing-service";

afterEach(() => {
  vi.unstubAllEnvs();
});

const valid = {
  currentCents: 4900,
  marginPct: 50,
  conversionProbability: 0.1,
  effortScore: 5,
  riskScore: 20,
  expectedReach: 1000,
};

describe("proposePrice", () => {
  it("delegiert an evaluateCommercial und vergibt ein Verdict", () => {
    const proposal = proposePrice(valid);
    expect(proposal.currentCents).toBe(4900);
    expect(proposal.proposedCents).toBe(4900);
    expect(["attraktiv", "pruefen", "zurueckstellen"]).toContain(proposal.verdict);
    expect(proposal.evaluation.expectedRevenueCents).toBeGreaterThanOrEqual(0);
    expect(proposal.evaluation.score).toBeGreaterThanOrEqual(0);
  });

  it("gibt bei null Reach/Probability zurueckstellen", () => {
    const proposal = proposePrice({ ...valid, conversionProbability: 0, expectedReach: 0 });
    expect(proposal.verdict).toBe("zurueckstellen");
  });
});

describe("buildAffiliateSyncPlan / validatePricingInput", () => {
  it("trennt neue Slugs (toSync) von bekannten (skipped)", () => {
    const plan = buildAffiliateSyncPlan({
      products: [
        { slug: "neu-1", title: "Neu", platform: "digistore24" },
        { slug: "ALT-1", title: "Alt", platform: "digistore24" },
      ],
      existingSlugs: ["alt-1"],
    });
    expect(plan.toSync.map((p) => p.slug)).toEqual(["neu-1"]);
    expect(plan.skipped.map((p) => p.slug)).toEqual(["ALT-1"]);
  });

  it("validiert Pricing-Inputs ehrlich", () => {
    expect(validatePricingInput(valid).ok).toBe(true);
    expect(validatePricingInput({ ...valid, marginPct: 150 }).ok).toBe(false);
    expect(validatePricingInput({ ...valid, conversionProbability: 2 }).ok).toBe(false);
    expect(validatePricingInput({ ...valid, currentCents: -1 }).ok).toBe(false);
  });
});

describe("Service Fail-Closed ohne DB", () => {
  it("meldet proposals/sync als PRECONDITION_FAILED", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(proposeCatalogPrices()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(syncAffiliateCatalog()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});

