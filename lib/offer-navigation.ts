import { isSubscriptionTier, type SubscriptionTier } from "./subscription-tiers-logic";

export function requestedOffer(value: unknown): SubscriptionTier | null {
  return isSubscriptionTier(value) ? value : null;
}

export function accountOfferPath(tier: SubscriptionTier) {
  return `/account?offer=${tier}`;
}
