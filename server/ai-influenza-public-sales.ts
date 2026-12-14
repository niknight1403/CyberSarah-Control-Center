import {
  aiInfluenzaBookingBlockReason,
  AI_INFLUENZA_PACKAGES,
  AI_INFLUENZA_PRICE_ENV,
  type AiInfluenzaPackageId,
} from "../lib/ai-influenza-team-logic";
import { liveOfferCheckoutConfigured } from "./public-offer-catalog";

/** Only these two service packages have a public guest purchase entry. */
export const PUBLIC_INFLUENZA_PACKAGES = ["starter", "growth"] as const;

export function aiInfluenzaPublicSales(env: Record<string, string | undefined>) {
  const validStripeSetup = liveOfferCheckoutConfigured(env);
  return {
    evidence: "configuration_only" as const,
    packages: PUBLIC_INFLUENZA_PACKAGES.map((id) => {
      const offer = AI_INFLUENZA_PACKAGES[id];
      const stripePrice = env[AI_INFLUENZA_PRICE_ENV[id]]?.trim();
      return {
        id,
        name: offer.name,
        monthlyPriceCents: offer.monthlyPriceCents,
        currency: offer.currency,
        deliverables: offer.deliverables,
        checkoutConfigured: !aiInfluenzaBookingBlockReason(id) && validStripeSetup && (!stripePrice || /^price_[a-z0-9]+$/i.test(stripePrice)),
      };
    }),
  };
}

export function aiInfluenzaGuestCheckoutAvailable(
  id: AiInfluenzaPackageId,
  env: Record<string, string | undefined>,
) {
  return aiInfluenzaPublicSales(env).packages.some((p) => p.id === id && p.checkoutConfigured);
}

export function matchesAiInfluenzaAdvertisedPrice(id: AiInfluenzaPackageId, price: {
  active: boolean;
  type: string;
  currency: string;
  unit_amount: number | null;
  recurring: { interval: string; interval_count: number; usage_type?: string } | null;
}) {
  const offer = AI_INFLUENZA_PACKAGES[id];
  return price.active && price.type === "recurring" && price.currency === offer.currency &&
    price.unit_amount === offer.monthlyPriceCents && price.recurring?.interval === "month" &&
    price.recurring.interval_count === 1 && price.recurring.usage_type === "licensed";
}
