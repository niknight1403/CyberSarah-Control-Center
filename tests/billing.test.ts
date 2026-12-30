import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import {
  assertCheckoutPrice,
  getStripeMode,
  isStripeSubscriptionEvent,
  pickSubscriptionPriceId,
  resetResolvedPriceIdCache,
  resolveTierPriceId,
  resolveSubscriptionPriceId,
  validateStripeSecretKey,
} from "../server/billing";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Stripe configuration", () => {
  it("defaults to live mode and accepts only a live secret key", () => {
    expect(getStripeMode()).toBe("live");
    expect(() =>
      validateStripeSecretKey("sk_live_example", "live"),
      validateStripeSecretKey("rk_live_example", "live"),
    ).not.toThrow();
    expect(() => validateStripeSecretKey("sk_test_example", "live")).toThrow(
      /passt nicht/,
    );
  });

  it("accepts test keys only when test mode is explicit", () => {
    vi.stubEnv("STRIPE_MODE", "test");
    expect(getStripeMode()).toBe("test");
    expect(() =>
      validateStripeSecretKey("sk_test_example", "test"),
      validateStripeSecretKey("rk_test_example", "test"),
    ).not.toThrow();
    expect(() => validateStripeSecretKey("sk_live_example", "test")).toThrow(
      /passt nicht/,
    );
  });

  it("rejects unknown modes", () => {
    vi.stubEnv("STRIPE_MODE", "sandbox");
    expect(() => getStripeMode()).toThrow(/STRIPE_MODE/);
  });

  it("routes subscription lifecycle events for database synchronization", () => {
    expect(isStripeSubscriptionEvent("customer.subscription.created")).toBe(
      true,
    );
    expect(isStripeSubscriptionEvent("customer.subscription.updated")).toBe(
      true,
    );
    expect(isStripeSubscriptionEvent("customer.subscription.deleted")).toBe(
      true,
    );
    expect(isStripeSubscriptionEvent("customer.subscription.paused")).toBe(
      true,
    );
    expect(isStripeSubscriptionEvent("invoice.paid")).toBe(false);
  });
});

describe("subscription price resolution", () => {
  const price = (over: Partial<{
    id: string;
    active: boolean;
    type: string;
    interval: string | null;
    amount: number;
    currency: string;
    product: string;
    lookupKey: string;
  }> = {}) => ({
    id: over.id ?? "price_real",
    active: over.active ?? true,
    type: over.type ?? "recurring",
    currency: over.currency ?? "eur",
    unit_amount: over.amount ?? 1234,
    product: over.product ?? "prod_expected",
    lookup_key: over.lookupKey ?? null,
    recurring: over.interval === null ? null : { interval: over.interval ?? "month", interval_count: 1, usage_type: "licensed" },
  });

  const fakeStripe = (
    retrieveImpl: (id: string) => Promise<unknown>,
    listData: unknown[] = [],
  ) => ({
    prices: {
      retrieve: vi.fn(retrieveImpl),
      list: vi.fn(async () => ({ data: listData })),
    },
  });

  const rejects = async (id: string) => {
    throw new Error(`No such price: '${id}'`);
  };

  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    resetResolvedPriceIdCache();
  });

  it("verwendet keinen gecachten Testmode-Preis nach Stripe-Key- oder Konfigurationswechsel", async () => {
    vi.stubEnv("STRIPE_MODE", "test");
    vi.stubEnv("STRIPE_SECRET_KEY", ["sk","test","mockaccountone"].join("_"));
    vi.stubEnv("STRIPE_PRICE_ID", "price_first");
    const api = fakeStripe(async id => price({id}));
    expect(await resolveSubscriptionPriceId(api)).toBe("price_first");
    expect(api.prices.retrieve).toHaveBeenCalledTimes(1);
    expect(await resolveSubscriptionPriceId(api)).toBe("price_first");
    expect(api.prices.retrieve).toHaveBeenCalledTimes(1);
    vi.stubEnv("STRIPE_MODE", "live");
    vi.stubEnv("STRIPE_SECRET_KEY", ["sk","live","mockaccounttwo"].join("_"));
    vi.stubEnv("STRIPE_PRICE_ID", "price_second");
    expect(await resolveSubscriptionPriceId(api)).toBe("price_second");
    expect(api.prices.retrieve).toHaveBeenCalledTimes(2);
  });

  it("uebernimmt den konfigurierten Preis, wenn Stripe ihn als aktiv und wiederkehrend bestaetigt", async () => {
    vi.stubEnv("STRIPE_PRICE_ID", "price_gueltig");
    const stripe = fakeStripe(async () => price({ id: "price_gueltig" }));
    await expect(resolveSubscriptionPriceId(stripe)).resolves.toBe("price_gueltig");
    expect(stripe.prices.retrieve).toHaveBeenCalledWith("price_gueltig");
  });

  it("weist falsch gebundene oder preislich abweichende konfigurierte Preisobjekte zurück", async () => {
    vi.stubEnv("STRIPE_PRICE_ID", "price_erwartet");
    vi.stubEnv("STRIPE_PRICE_AMOUNT_CENTS", "1234");
    const wrongId = fakeStripe(async () => price({ id: "price_anders" }));
    await expect(resolveSubscriptionPriceId(wrongId)).rejects.toThrow(/konnte nicht/);

    resetResolvedPriceIdCache();
    const wrongAmount = fakeStripe(async () => price({ id: "price_erwartet", amount: 5678 }));
    await expect(resolveSubscriptionPriceId(wrongAmount)).rejects.toThrow(/konnte nicht/);
  });

  it("verwirft bei der Lookup-Auflösung Preisobjekte mit abweichendem Lookup-Key", async () => {
    vi.stubEnv("STRIPE_PRICE_LOOKUP_KEY", "cybersarah-monthly");
    const stripe = fakeStripe(rejects, [price({ id: "price_wrong_lookup", lookupKey: "other-monthly" })]);
    await expect(resolveSubscriptionPriceId(stripe)).rejects.toThrow(/konnte nicht/);
  });

  it("verwirft bei der Produktauflösung Preise eines anderen Produkts", async () => {
    vi.stubEnv("STRIPE_PRODUCT_MONATLICH", "prod_expected");
    const stripe = fakeStripe(rejects, [price({ id: "price_wrong_product", product: "prod_other" })]);
    await expect(resolveSubscriptionPriceId(stripe)).rejects.toThrow(/konnte nicht/);
  });

  it("validiert einen expliziten Tarifpreis vor seiner Verwendung für einen Checkout", async () => {
    vi.stubEnv("STRIPE_PRICE_ID_PRO", "price_pro");
    vi.stubEnv("STRIPE_PRICE_AMOUNT_CENTS_PRO", "1999");
    const wrongAmount = fakeStripe(async () => price({ id: "price_pro", amount: 999 }));
    await expect(resolveTierPriceId(wrongAmount, "pro")).rejects.toThrow(/Betrag/);
    expect(wrongAmount.prices.retrieve).toHaveBeenCalledWith("price_pro");

    const wrongCurrency = fakeStripe(async () => price({ id: "price_pro", amount: 1999, currency: "usd" }));
    await expect(resolveTierPriceId(wrongCurrency, "pro")).rejects.toThrow(/Währung/);
  });

  it("prüft zusätzlich erwartete Produkt- und Lookup-Key-Bindungen", () => {
    expect(() => assertCheckoutPrice(price({ id: "price_bound", product: "prod_other" }), {
      id: "price_bound", productId: "prod_expected", type: "recurring",
    })).toThrow(/Produkt/);
    expect(() => assertCheckoutPrice(price({ id: "price_bound", lookupKey: "other-key" }), {
      id: "price_bound", lookupKey: "expected-key", type: "recurring",
    })).toThrow(/Lookup-Key/);
    expect(() => assertCheckoutPrice(price({ id: "price_bound", currency: "usd" }), {
      id: "price_bound", currency: "eur", type: "recurring",
    })).toThrow(/Währung/);
  });

  it("verwirft einen Einmalpreis, dessen Betrag vom kanonischen Paketpreis abweicht", () => {
    const tokenPrice = price({ id: "price_token_pack", type: "one_time", interval: null, amount: 499 });
    expect(assertCheckoutPrice(tokenPrice, {
      id: "price_token_pack", amountCents: 499, currency: "eur", type: "one_time",
    }).unit_amount).toBe(499);
    expect(() => assertCheckoutPrice(tokenPrice, {
      id: "price_token_pack", amountCents: 1999, currency: "eur", type: "one_time",
    })).toThrow(/Betrag/);
  });

  it("faellt bei abgelehntem Preis auf STRIPE_PRODUCT_MONATLICH zurueck", async () => {
    vi.stubEnv("STRIPE_PRICE_ID", "price_DEINE_ECHTE_ID");
    vi.stubEnv("STRIPE_PRODUCT_MONATLICH", "prod_monatlich");
    const stripe = fakeStripe(rejects, [price({ id: "price_aus_produkt", product: "prod_monatlich" })]);
    await expect(resolveSubscriptionPriceId(stripe)).resolves.toBe("price_aus_produkt");
    expect(stripe.prices.list).toHaveBeenCalledWith({
      product: "prod_monatlich",
      active: true,
      limit: 100,
    });
  });

  it("loest einen stabilen Stripe-Lookup-Key autonom auf", async () => {
    vi.stubEnv("STRIPE_PRICE_LOOKUP_KEY", "cybersarah-monthly");
    const stripe = fakeStripe(rejects, [price({ id: "price_lookup", lookupKey: "cybersarah-monthly" })]);
    await expect(resolveSubscriptionPriceId(stripe)).resolves.toBe("price_lookup");
    expect(stripe.prices.list).toHaveBeenCalledWith({
      lookup_keys: ["cybersarah-monthly"],
      active: true,
      limit: 100,
    });
  });

  it("ignoriert inaktive oder einmalige Produktpreise", async () => {
    vi.stubEnv("STRIPE_PRODUCT_MONATLICH", "prod_monatlich");
    const stripe = fakeStripe(
      rejects,
      [price({ id: "price_inaktiv", active: false }), price({ id: "price_once", type: "one_time" })],
    );
    await expect(resolveSubscriptionPriceId(stripe)).rejects.toThrow(/konnte nicht/);
  });

  it("bevorzugt unter mehreren Produktpreisen das Monats-Intervall", () => {
    const picked = pickSubscriptionPriceId([
      price({ id: "price_year", interval: "year" }),
      price({ id: "price_month", interval: "month" }),
    ]);
    expect(picked?.id).toBe("price_month");
  });

  it("cacht die erfolgreiche Aufloesung prozessweit", async () => {
    vi.stubEnv("STRIPE_PRICE_ID", "price_gueltig");
    const stripe = fakeStripe(async () => price({ id: "price_gueltig" }));
    await expect(resolveSubscriptionPriceId(stripe)).resolves.toBe("price_gueltig");
    const zweiter = fakeStripe(async () => {
      throw new Error("sollte nicht aufgerufen werden");
    });
    await expect(resolveSubscriptionPriceId(zweiter)).resolves.toBe("price_gueltig");
  });

  it("wirft eine klare Fehlermeldung ohne Konfiguration", async () => {
    const stripe = fakeStripe(rejects);
    await expect(resolveSubscriptionPriceId(stripe)).rejects.toThrow(/STRIPE_PRICE_ID/);
  });
});

function signTestPayload(payload: string) {
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", "whsec_gueltig").update(`${t}.${payload}`).digest("hex");
  return `t=${t},v1=${v1}`;
}

describe("Stripe-Webhook-Härtung (Sprint 278)", () => {
  it("wirft StripeWebhookSignatureError bei ungültiger Signatur (→ HTTP 400)", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_" + "a".repeat(25));
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_gueltig");
    vi.stubEnv("STRIPE_PRICE_ID", "price_gueltig");
    vi.stubEnv("APP_BASE_URL", "https://app.cybersarah-ki.com");
    const { processStripeWebhook, StripeWebhookSignatureError } = await import("../server/billing");
    await expect(
      processStripeWebhook(Buffer.from("{}"), "sig-ungueltig"),
    ).rejects.toBeInstanceOf(StripeWebhookSignatureError);
    vi.unstubAllEnvs();
  });

  it("erkennt Duplikat-Events per ID und arbeitet sie nicht doppelt ab", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_" + "a".repeat(25));
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_gueltig");
    vi.stubEnv("STRIPE_PRICE_ID", "price_gueltig");
    vi.stubEnv("APP_BASE_URL", "https://app.cybersarah-ki.com");
    const { processStripeWebhook, StripeWebhookSignatureError } = await import("../server/billing");
    const event = JSON.stringify({ id: "evt_dup", livemode: true, type: "irgendwas.anders", data: { object: {} } });
    const signature = signTestPayload(event);
    const seen = new Set<string>();
    const mark = (id: string) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    };
    const first = await processStripeWebhook(Buffer.from(event), signature, { markEventSeen: mark });
    const second = await processStripeWebhook(Buffer.from(event), signature, { markEventSeen: mark });
    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(StripeWebhookSignatureError).toBeDefined();
    vi.unstubAllEnvs();
  });

  it("verwirft fehlgeschlagenen Webhook nicht und laesst Stripe ihn erneut zustellen", async () => {
    vi.stubEnv("STRIPE_MODE", "test");
    vi.stubEnv("STRIPE_SECRET_KEY", ["sk", "test", "localmocktoken123456789"].join("_"));
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_gueltig");
    vi.stubEnv("APP_BASE_URL", "https://app.cybersarah-ki.com");
    const { processStripeWebhook, StripeWebhookProcessingError } = await import("../server/billing");
    const event = JSON.stringify({
      id: "evt_retry_after_failure_2026", livemode: false, type: "invoice.payment_failed",
      data: { object: { parent: null } },
    });
    const signature = signTestPayload(event);
    const recorded = new Set<string>();
    const mark = (id: string) => {
      if (recorded.has(id)) return false;
      recorded.add(id);
      return true;
    };
    let calls = 0;
    await expect(processStripeWebhook(Buffer.from(event), signature, {
      markEventSeen: mark,
      sendAlert: async () => { calls++; throw new Error("Ops notifier down"); },
    })).rejects.toBeInstanceOf(StripeWebhookProcessingError);
    expect(recorded.size).toBe(0);
    const replay = await processStripeWebhook(Buffer.from(event), signature, {
      markEventSeen: mark,
      sendAlert: async () => { calls++; },
    });
    expect(replay.duplicate).toBe(false);
    expect(calls).toBe(2);
    expect(recorded.size).toBe(1);
    const duplicate = await processStripeWebhook(Buffer.from(event), signature, {
      markEventSeen: mark, sendAlert: async () => undefined,
    });
    expect(duplicate.duplicate).toBe(true);
    vi.unstubAllEnvs();
  });

  it("sendet bei payment_failed einen Ops-Alert und zählt den Sync als erledigt", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_" + "a".repeat(25));
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_gueltig");
    vi.stubEnv("STRIPE_PRICE_ID", "price_gueltig");
    vi.stubEnv("APP_BASE_URL", "https://app.cybersarah-ki.com");
    const { processStripeWebhook, StripeWebhookProcessingError } = await import("../server/billing");
    const event = JSON.stringify({ id: "evt_pay_fail", livemode: true, type: "invoice.payment_failed", data: { object: { parent: null } } });
    const signature = signTestPayload(event);
    const alerts: string[] = [];
    const result = await processStripeWebhook(Buffer.from(event), signature, {
      sendAlert: async (message: string) => {
        alerts.push(message);
      },
      markEventSeen: () => true,
    });
    expect(result.eventType).toBe("invoice.payment_failed");
    expect(alerts.length).toBe(1);
    expect(alerts[0]).toContain("Zahlung fehlgeschlagen");
    expect(StripeWebhookProcessingError).toBeDefined();
    vi.unstubAllEnvs();
  });
});
