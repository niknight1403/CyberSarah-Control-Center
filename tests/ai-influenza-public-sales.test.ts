import { describe, expect, it } from "vitest";
import { aiInfluenzaGuestCheckoutAvailable, aiInfluenzaPublicSales, matchesAiInfluenzaAdvertisedPrice } from "../server/ai-influenza-public-sales";
import { hasPaidAiInfluenzaGuestCheckout } from "../lib/guest-checkout-logic";

const env = { STRIPE_MODE: "live", STRIPE_SECRET_KEY: "rk_live_fixture", STRIPE_WEBHOOK_SECRET: "whsec_fixture", APP_BASE_URL: "https://shop.example.invalid" };

describe("AI Influenza public sales", () => {
  it("only exposes Starter and Growth and never exposes provider configuration", () => {
    const sale = aiInfluenzaPublicSales({ ...env, STRIPE_AI_INFLUENZA_PRICE_ID_STARTER: "price_fixture" });
    expect(sale.packages.map((p) => p.id)).toEqual(["starter", "growth"]);
    expect(sale.packages.map(p => p.checkoutConfigured)).toEqual([true, false]);
    expect(aiInfluenzaGuestCheckoutAvailable("growth", env)).toBe(false);
    expect(JSON.stringify(sale)).not.toMatch(/_fixture|shop\.example/);
    expect(aiInfluenzaGuestCheckoutAvailable("elite", env)).toBe(false);
    expect(aiInfluenzaGuestCheckoutAvailable("business", env)).toBe(false);
  });

  it("fails closed on test mode, missing webhook or malformed package price", () => {
    for (const invalid of [{ ...env, STRIPE_MODE: "test" }, { ...env, STRIPE_WEBHOOK_SECRET: "" }, { ...env, STRIPE_AI_INFLUENZA_PRICE_ID_STARTER: "price_" }]) {
      expect(aiInfluenzaGuestCheckoutAvailable("starter", invalid)).toBe(false);
    }
  });

  it("validates the advertised amount and monthly recurring terms before starting Checkout", () => {
    const valid = { active: true, type: "recurring", currency: "eur", unit_amount: 29900, recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } };
    expect(matchesAiInfluenzaAdvertisedPrice("starter", valid)).toBe(true);
    for (const invalid of [{ ...valid, active: false }, { ...valid, currency: "usd" }, { ...valid, unit_amount: 99900 }, { ...valid, recurring: { ...valid.recurring, interval_count: 2 } }, { ...valid, recurring: { ...valid.recurring, usage_type: "metered" } }]) {
      expect(matchesAiInfluenzaAdvertisedPrice("starter", invalid)).toBe(false);
    }
  });

  it("requires a paid, positive EUR subscription before creating guest access", () => {
    const paid = { metadata: { businessUnit: "ai-influenza-team", guest: "1" }, mode: "subscription", payment_status: "paid", currency: "eur", amount_total: 29900 };
    expect(hasPaidAiInfluenzaGuestCheckout(paid)).toBe(true);
    for (const invalid of [{ ...paid, payment_status: "unpaid" }, { ...paid, payment_status: "no_payment_required" }, { ...paid, amount_total: 0 }, { ...paid, mode: "payment" }, { ...paid, metadata: {} }]) {
      expect(hasPaidAiInfluenzaGuestCheckout(invalid)).toBe(false);
    }
  });
});
