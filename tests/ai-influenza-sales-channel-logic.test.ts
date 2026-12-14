import { describe, it, expect } from "vitest";
import {
  digistore24PaymentPlanDraft,
  planDigistore24CatalogEntry,
  planSalesCatalog,
  planStripeCatalogEntry,
  resolveDigistore24Urls,
  stripeIdempotencyKey,
  stripeLookupKey,
  toMajorUnits,
} from "../lib/ai-influenza-sales-channel-logic";
import { AI_INFLUENZA_PACKAGES, AI_INFLUENZA_PACKAGE_IDS } from "../lib/ai-influenza-team-logic";

describe("toMajorUnits", () => {
  it("rechnet Cent in Hauptwaehrung", () => {
    expect(toMajorUnits(29900)).toBe(299);
    expect(toMajorUnits(1234)).toBe(12.34);
    expect(toMajorUnits(0)).toBe(0);
  });

  it("weist unbrauchbare Betraege zurueck", () => {
    expect(() => toMajorUnits(-1)).toThrow(/unbrauchbar/);
    expect(() => toMajorUnits(Number.NaN)).toThrow(/unbrauchbar/);
  });
});

describe("planStripeCatalogEntry", () => {
  it("legt Produkt und monatlichen Preis mit Lookup-Key an", () => {
    const plan = planStripeCatalogEntry("growth");
    expect(plan.action).toBe("create");
    expect(plan.steps.map((step) => step.method)).toEqual(["products.create", "prices.create"]);
    const price = plan.steps[1].payload;
    expect(price.currency).toBe("eur");
    expect(price.unit_amount).toBe(99900);
    expect(price.recurring).toEqual({ interval: "month" });
    expect(price.lookup_key).toBe(stripeLookupKey("growth"));
    expect(plan.envTarget).toBe("STRIPE_AI_INFLUENZA_PRICE_ID_GROWTH");
    expect(plan.blockers).toEqual([]);
  });

  it("ueberspringt ein bereits verdrahtetes Preis-Objekt", () => {
    const plan = planStripeCatalogEntry("starter", { existingPriceId: "price_123" });
    expect(plan.action).toBe("skip");
    expect(plan.steps).toEqual([]);
  });

  it("meldet eine falsche Preis-ID als Blocker, statt sie zu benutzen", () => {
    const plan = planStripeCatalogEntry("starter", { existingPriceId: "prod_123" });
    expect(plan.action).toBe("skip");
    expect(plan.blockers[0]).toContain("beginnt nicht mit price_");
  });

  it("aendert den Idempotenz-Schluessel mit dem Preis", () => {
    expect(stripeIdempotencyKey("business")).toBe(
      `ai-influenza-catalog-business-${AI_INFLUENZA_PACKAGES.business.monthlyPriceCents}`,
    );
  });
});

describe("planDigistore24CatalogEntry", () => {
  it("nutzt die Feldnamen der Digistore24-API in snake_case", () => {
    const plan = planDigistore24CatalogEntry("growth", {
      salespageUrl: "https://cybersarah-control-center-hmlc.onrender.com/ai-influenza",
      thankyouUrl: "https://cybersarah-control-center-hmlc.onrender.com/danke",
      imageUrl: "https://cybersarah-control-center-hmlc.onrender.com/og.png",
      apiKeyConfigured: true,
    });
    const product = plan.steps[0].payload.data as Record<string, unknown>;
    expect(plan.steps[0].method).toBe("createProduct");
    expect(product.name_intern).toBe("ai-influenza-growth");
    expect(product.name_de).toBe("AI Influenza Team Growth");
    expect(product.salespage_url).toBe("https://cybersarah-control-center-hmlc.onrender.com/ai-influenza");
    expect(product.thankyou_url).toBe("https://cybersarah-control-center-hmlc.onrender.com/danke");
    expect(product.image_url).toBe("https://cybersarah-control-center-hmlc.onrender.com/og.png");
    expect(plan.blockers).toEqual([]);
  });

  it("legt den Preis in den Zahlungsplan, nicht ins Produkt", () => {
    const plan = planDigistore24CatalogEntry("business", {
      salespageUrl: "https://x.de/p",
      thankyouUrl: "https://x.de/t",
      apiKeyConfigured: true,
    });
    const product = plan.steps[0].payload.data as Record<string, unknown>;
    expect(product).not.toHaveProperty("price");
    const draft = digistore24PaymentPlanDraft("business");
    const data = draft.payload.data as Record<string, unknown>;
    expect(data.first_amount).toBe(2499);
    expect(data.other_amounts).toBe(2499);
    expect(data.currency).toBe("EUR");
  });

  it("verlangt Freigabe fuer den Zahlungsplan und laesst ihn inaktiv", () => {
    const draft = digistore24PaymentPlanDraft("starter");
    expect(draft.requiresReview).toBe(true);
    expect(draft.usesResultOf).toBe("createProduct");
    expect((draft.payload.data as Record<string, unknown>).is_active).toBe(false);
    expect(draft.note).toContain("is_active=false");
  });

  it("sammelt Blocker, wenn Schluessel oder Seiten fehlen", () => {
    const plan = planDigistore24CatalogEntry("starter");
    expect(plan.action).toBe("create");
    expect(plan.blockers).toEqual([
      "DIGISTORE24_API_KEY fehlt.",
      "salespage_url fehlt — Digistore24 braucht eine Verkaufsseite.",
      "thankyou_url fehlt — ohne Danke-Seite keine Auslieferung.",
    ]);
  });

  it("ueberspringt ein vorhandenes Produkt", () => {
    const plan = planDigistore24CatalogEntry("starter", { existingProductId: "12345", apiKeyConfigured: true });
    expect(plan.action).toBe("skip");
    expect(plan.reason).toContain("12345");
  });
});

describe("planSalesCatalog", () => {
  it("deckt jedes Paket auf beiden Kanaelen ab", () => {
    const packages = AI_INFLUENZA_PACKAGE_IDS.length;
    const result = planSalesCatalog({ env: {} });
    expect(result.plans).toHaveLength(packages * 2);
    expect(result.plans.filter((plan) => plan.channel === "stripe")).toHaveLength(packages);
    expect(result.plans.filter((plan) => plan.channel === "digistore24")).toHaveLength(packages);
  });

  it("ohne Schluessel und Seiten ist der Digistore24-Teil blockiert, Stripe nicht", () => {
    const packages = AI_INFLUENZA_PACKAGE_IDS.length;
    const result = planSalesCatalog({ env: {} });
    expect(result.blocked).toBe(packages);
    expect(result.creatable).toBe(packages);
    expect(result.needsReview).toBe(packages);
  });

  it("mit vollstaendiger Konfiguration bleibt nur die Freigabe offen", () => {
    const result = planSalesCatalog({
      env: { DIGISTORE24_API_KEY: "key" },
      digistore24: { salespageUrl: "https://x.de/p", thankyouUrl: "https://x.de/t" },
    });
    const packages = AI_INFLUENZA_PACKAGE_IDS.length;
    expect(result.blocked).toBe(0);
    expect(result.creatable).toBe(packages * 2);
    expect(result.needsReview).toBe(packages);
  });

  it("respektiert vorhandene Preis- und Produkt-IDs", () => {
    // Preise fuer alle Pakete, Digistore24-Produkt nur fuer Starter.
    const stripeEnv = Object.fromEntries(
      AI_INFLUENZA_PACKAGE_IDS.map((id) => [`STRIPE_AI_INFLUENZA_PRICE_ID_${id.toUpperCase()}`, `price_${id}`]),
    );
    const result = planSalesCatalog({
      env: {
        ...stripeEnv,
        DIGISTORE24_API_KEY: "key",
        DIGISTORE24_PRODUCT_ID_STARTER: "111",
      },
      digistore24: { salespageUrl: "https://x.de/p", thankyouUrl: "https://x.de/t" },
    });
    expect(result.plans.every((plan) => plan.channel !== "stripe" || plan.action === "skip")).toBe(true);
    // Nur das vorhandene Starter-Produkt wird uebersprungen, der Rest ist neu.
    expect(result.creatable).toBe(AI_INFLUENZA_PACKAGE_IDS.length - 1);
  });
});

describe("resolveDigistore24Urls", () => {
  it("zeigt ohne Konfiguration auf die eigenen Seiten", () => {
    const urls = resolveDigistore24Urls({});
    expect(urls.salespageUrl).toBe("https://cybersarah-control-center-hmlc.onrender.com/ai-influenza");
    expect(urls.thankyouUrl).toBe("https://cybersarah-control-center-hmlc.onrender.com/ai-influenza-danke");
  });

  it("nimmt APP_BASE_URL und schneidet Schraegstriche ab", () => {
    const urls = resolveDigistore24Urls({ APP_BASE_URL: "https://shop.example.com/" });
    expect(urls.salespageUrl).toBe("https://shop.example.com/ai-influenza");
    expect(urls.thankyouUrl).toBe("https://shop.example.com/ai-influenza-danke");
  });

  it("laesst sich einzeln ueberschreiben", () => {
    const urls = resolveDigistore24Urls({ DIGISTORE24_SALES_URL: "https://d24.example.com/p" });
    expect(urls.salespageUrl).toBe("https://d24.example.com/p");
    expect(urls.thankyouUrl).toBe("https://cybersarah-control-center-hmlc.onrender.com/ai-influenza-danke");
  });

  it("macht ohne Schluessel nur noch den Schluessel zum Blocker", () => {
    const result = planSalesCatalog({ env: {} });
    const starter = result.plans.find((plan) => plan.channel === "digistore24" && plan.packageId === "starter");
    expect(starter?.blockers).toEqual(["DIGISTORE24_API_KEY fehlt."]);
  });

  it("weist eine unverschluesselte Verkaufsseite zurueck", () => {
    const plan = planDigistore24CatalogEntry("starter", {
      salespageUrl: "http://example.com/p",
      thankyouUrl: "https://example.com/t",
      apiKeyConfigured: true,
    });
    expect(plan.blockers).toContain("salespage_url muss https sein.");
  });
});
