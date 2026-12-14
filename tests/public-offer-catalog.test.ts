import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { publicOfferCatalog, revenueLaunchChecklist } from "../server/public-offer-catalog";
import { accountOfferPath, requestedOffer } from "../lib/offer-navigation";
import { resolvePostLoginPath } from "../lib/post-login-navigation-logic";
import { mapUrlPathToWebFile } from "../lib/static-web-logic";

const env = {
  STRIPE_SECRET_KEY: "sk_live_fixture",
  STRIPE_WEBHOOK_SECRET: "whsec_fixture",
  STRIPE_PRICE_ID: "price_liteFixture",
  STRIPE_PRICE_ID_PRO: "price_proFixture",
  TIER_PRICE_CENTS_PRO: "4900",
  APP_BASE_URL: "https://app.example.com",
};

describe("server-owned public offer catalog", () => {
  it("uses configured prices and returns only safe public fields", () => {
    const result = publicOfferCatalog(env);
    expect(result.evidence).toBe("configuration_only");
    expect(result.offers.map((offer) => [offer.tier, offer.checkoutConfigured])).toEqual([
      ["lite", true], ["pro", true], ["expert", false],
    ]);
    expect(result.offers[1].priceLabel).toBe("49,00 € / Monat");
    expect(result.offers[0].priceLabel).toBe("Preis auf Anfrage");
    expect(JSON.stringify(result)).not.toMatch(/sk_live|whsec|proFixture|app\.example/);
  });

  it.each([
    { STRIPE_MODE: "test" }, { STRIPE_WEBHOOK_SECRET: "" }, { STRIPE_SECRET_KEY: "sk_test_fixture" },
    { APP_BASE_URL: "http://app.example.com" }, { APP_BASE_URL: "https://user:pass@app.example.com" },
    { STRIPE_PRICE_ID: "prod_invalid" },
  ])("closes public purchase entry if production configuration is not usable", (patch) => {
    expect(publicOfferCatalog({ ...env, ...patch }).offers.every((offer) => !offer.checkoutConfigured)).toBe(true);
  });

  it.each(["49.99", "49cents", "450000000000000000000"])("does not display malformed cents", (value) => {
    expect(publicOfferCatalog({ ...env, TIER_PRICE_CENTS_PRO: value }).offers[1].price.amountCents).toBeNull();
  });

  it("ranks the next step from evidence without inventing sales", () => {
    expect(revenueLaunchChecklist({})).toMatchObject({ next: { id: "configure_offer" }, paymentVerified: false, trafficMeasured: false });
    expect(revenueLaunchChecklist(env).next.id).toBe("show_price");
    expect(revenueLaunchChecklist({ ...env, TIER_PRICE_CENTS_LITE: "900" }).next.id).toBe("verify_then_distribute");
  });
});

describe("public acquisition entry", () => {
  it("preserves only a known tier through login without external redirects", () => {
    expect(requestedOffer("pro")).toBe("pro");
    expect(resolvePostLoginPath(accountOfferPath("pro"))).toBe("/account?offer=pro");
    expect(requestedOffer(["pro", "expert"])).toBeNull();
    expect(requestedOffer("//evil.example")).toBeNull();
  });

  it("provides crawlable offers without scripts, tracker requests or hard-coded prices", () => {
    const html = readFileSync("public/angebote.html", "utf8");
    const sitemap = readFileSync("public/sitemap.xml", "utf8");
    expect(mapUrlPathToWebFile("/angebote")).toBe("angebote.html");
    expect(sitemap).toContain("<loc>https://cybersarah-control-center-hmlc.onrender.com/angebote</loc>");
    expect(html).toContain('<link rel="canonical" href="https://cybersarah-control-center-hmlc.onrender.com/angebote">');
    for (const route of ["/landing", "/ai-influenza", "/impressum", "/datenschutz", "/agb"]) {
      expect(html).toContain(`href="${route}"`);
    }
    expect(html).not.toMatch(/<script|<iframe|\d+\s?€/i);
  });
});
