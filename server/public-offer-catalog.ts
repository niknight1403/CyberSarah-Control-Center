import { buildTierPresentations } from "../lib/pricing-logic";
import { tierPriceId } from "../lib/subscription-tiers-logic";

type Env = Record<string, string | undefined>;
const validPrice = (value: string | null | undefined) => /^price_[a-z0-9]+$/i.test(value?.trim() ?? "");

function validAppOrigin(raw: string | undefined) {
  try {
    const url = new URL(raw?.trim() ?? "");
    return url.protocol === "https:" && !url.username && !url.password &&
      !url.search && !url.hash && url.pathname === "/";
  } catch {
    return false;
  }
}

/** Configuration evidence only. No Stripe requests, session creation, or raw config in responses. */
export function liveOfferCheckoutConfigured(env: Env) {
  const mode = (env.STRIPE_MODE ?? "live").trim().toLowerCase();
  return mode === "live" &&
    /^(?:sk|rk)_live_[a-z0-9_]+$/i.test(env.STRIPE_SECRET_KEY?.trim() ?? "") &&
    /^whsec_[a-z0-9_]+$/i.test(env.STRIPE_WEBHOOK_SECRET?.trim() ?? "") &&
    validAppOrigin(env.APP_BASE_URL) &&
    (!env.STRIPE_PRICE_ID?.trim() || validPrice(env.STRIPE_PRICE_ID));
}

export function publicOfferCatalog(env: Env) {
  const liveSetup = liveOfferCheckoutConfigured(env);
  const offers = buildTierPresentations(env).map((tier) => {
    const explicit = tierPriceId(tier.tier, env);
    const priceId = explicit ?? (tier.tier === "lite" ? env.STRIPE_PRICE_ID : null);
    return { ...tier, checkoutConfigured: liveSetup && validPrice(priceId) };
  });
  return { offers, evidence: "configuration_only" as const };
}

/** Ordered, read-only actions. Never infer traffic, conversions or revenue from configuration. */
export function revenueLaunchChecklist(env: Env) {
  const { offers } = publicOfferCatalog(env);
  const configured = offers.filter((offer) => offer.checkoutConfigured);
  const missingPricing = configured.some((offer) => offer.price.amountCents === null);
  const next = configured.length === 0
    ? { id: "configure_offer", title: "Ein kaufbares Angebot vorbereiten", detail: "Zuerst einen Live-Tarif mit Stripe-Preis, Webhook und HTTPS-Rücksprung konfigurieren. Anschließend Sandbox-Abnahme separat durchführen." }
    : missingPricing
      ? { id: "show_price", title: "Den Monatspreis vor dem Login zeigen", detail: "Die öffentlich angezeigten Cent-Beträge mit den aktiven Stripe-Preisen abgleichen." }
      : { id: "verify_then_distribute", title: "Kaufweg abnehmen, dann Reichweite aufbauen", detail: "Den Kaufweg im Testmodus nachweisen. Danach zunächst einen Kanal mit der Angebotsseite bespielen und bestätigte Abschlüsse beobachten." };
  return { configuredOffers: configured.length, next, paymentVerified: false, trafficMeasured: false };
}
