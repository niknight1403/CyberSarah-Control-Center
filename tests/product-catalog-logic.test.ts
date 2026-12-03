/**
 * Produkt-/Katalog-System (OS v5): reine Logik + Fail-Closed des Service.
 * Keine DB noetig — ohne DATABASE_URL muss der Service ehrlich
 * PRECONDITION_FAILED melden statt erfundener Daten.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  PRODUCT_CATALOG_KINDS,
  buildCatalogSlug,
  catalogVerdict,
  isProductCatalogKind,
  planCatalogSync,
  scoreCatalogProduct,
  summarizeCatalog,
  validateCatalogInput,
} from "../lib/product-catalog-logic";
import type { ProductIdea } from "../lib/product-autopilot-logic";
import { createCatalogOffer, listCatalog, syncCatalogFromIdeas } from "../server/product-catalog-service";

const idea = (slug: string, approved = true): ProductIdea => ({
  slug,
  name: `Produkt ${slug}`,
  priceCents: 4900,
  interval: "1_month",
  description: "Beschreibung",
  accessInstructions: "Zugang",
  rationale: "Begruendung",
  approved,
});

afterEach(() => {
  vi.unstubAllEnvs();
});
describe("Katalog-Kinds und Slug", () => {
  it("definiert exakt die 6 Katalog-Kinds", () => {
    expect(PRODUCT_CATALOG_KINDS).toEqual([
      "affiliate",
      "digital",
      "subscription",
      "b2b",
      "lead-magnet",
      "digistore24_product",
    ]);
    expect(isProductCatalogKind("digital")).toBe(true);
    expect(isProductCatalogKind("live")).toBe(false);
    expect(isProductCatalogKind(undefined)).toBe(false);
  });

  it("baut stabile Slugs aus Namen", () => {
    expect(buildCatalogSlug("CyberSarah Agentur-OS - Starter")).toBe("cybersarah-agentur-os-starter");
    expect(buildCatalogSlug("Übung & Coaching!")).toBe("uebung-coaching");
    expect(buildCatalogSlug("")).toBe("angebot");
  });
});

describe("Score und Verdict", () => {
  const input = {
    priceCents: 29900,
    marginPct: 80,
    conversionProbability: 0.05,
    effortScore: 5,
    riskScore: 20,
    expectedReach: 1000,
  };

  it("delegiert an evaluateCommercial und vergibt ein Urteil", () => {
    const result = scoreCatalogProduct(input);
    expect(result.expectedRevenueCents).toBeGreaterThan(0);
    expect(result.expectedProfitCents).toBeGreaterThan(0);
    expect(result.verdict).toBe(catalogVerdict(result.score));
    expect(["promising", "test", "hold"]).toContain(result.verdict);
  });

  it("stufed Verdicts nach Score", () => {
    expect(catalogVerdict(90)).toBe("promising");
    expect(catalogVerdict(50)).toBe("test");
    expect(catalogVerdict(10)).toBe("hold");
    expect(catalogVerdict(Number.NaN)).toBe("hold");
  });
});

describe("planCatalogSync", () => {
  it("ueberspringt Duplikate und nicht freigegebene Ideen", () => {
    const plan = planCatalogSync({
      existingSlugs: ["alpha"],
      ideas: [idea("alpha"), idea("beta", false), idea("gamma")],
      maxPerRun: 3,
    });
    expect(plan.toCreate.map((i) => i.slug)).toEqual(["gamma"]);
    expect(plan.skipped).toEqual([
      { slug: "alpha", reason: "already_exists" },
      { slug: "beta", reason: "not_approved" },
    ]);
  });

  it("deckelt auf maxPerRun (hoechstens MAX_PRODUCTS_PER_RUN)", () => {
    const plan = planCatalogSync({
      existingSlugs: [],
      ideas: [idea("a"), idea("b"), idea("c"), idea("d"), idea("e")],
      maxPerRun: 2,
    });
    expect(plan.toCreate.map((i) => i.slug)).toEqual(["a", "b"]);
    expect(plan.skipped.filter((s) => s.reason === "cap_reached")).toHaveLength(3);
  });
});

describe("summarizeCatalog und validateCatalogInput", () => {
  it("summiert Offers und Affiliate-Scores", () => {
    expect(
      summarizeCatalog(
        [{ status: "active" }, { status: "draft" }, { status: "active" }],
        [{ score: 80 }, { score: 40 }, { score: null }],
      ),
    ).toEqual({ totalOffers: 3, activeOffers: 2, totalAffiliates: 3, avgScore: 60 });
    expect(summarizeCatalog([], [])).toMatchObject({ totalOffers: 0, avgScore: null });
  });

  it("validiert Admin-Input ehrlich", () => {
    expect(validateCatalogInput({ kind: "digital", name: "Starter", priceCents: 100 })).toEqual({ ok: true });
    expect(validateCatalogInput({ kind: "live", name: "Starter" }).ok).toBe(false);
    expect(validateCatalogInput({ kind: "digital", name: "x" }).ok).toBe(false);
    expect(validateCatalogInput({ kind: "digital", name: "Starter", marginPct: 150 }).ok).toBe(false);
  });
});

describe("Service Fail-Closed ohne DB", () => {
  it("meldet listCatalog/syncCatalogFromIdeas/createCatalogOffer als PRECONDITION_FAILED", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(listCatalog()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(syncCatalogFromIdeas()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(
      createCatalogOffer({ kind: "digital", name: "Starter" }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});



describe("catalog hardening", () => {
  it("rejects coerced prices and fractional margins", () => {
    expect(validateCatalogInput({ kind: "digital", name: "Starter", priceCents: "100" }).ok).toBe(false);
    expect(validateCatalogInput({ kind: "digital", name: "Starter", marginPct: 10.5 }).ok).toBe(false);
  });
  it("deduplicates within one sync plan", () => {
    expect(planCatalogSync({ existingSlugs: [], ideas: [idea("same"), idea("same")], maxPerRun: 3 }).toCreate).toHaveLength(1);
  });
});
