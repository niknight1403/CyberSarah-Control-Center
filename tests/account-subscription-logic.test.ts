import { describe, expect, it } from "vitest";
import {
  canStartNewAccountSubscription,
  chooseAccountSubscription,
  isAiInfluenzaSubscription,
  shouldOfferAccountCheckout,
  subscriptionBlocksAccountCheckout,
} from "../lib/account-subscription-logic";

describe("account subscription routing", () => {
  it("does not mistake AI Influenza for a CyberSarah account tier", () => {
    const service = { status: "active", metadata: { businessUnit: "ai-influenza-team" } };
    expect(isAiInfluenzaSubscription(service.metadata)).toBe(true);
    expect(subscriptionBlocksAccountCheckout(service)).toBe(false);
    expect(subscriptionBlocksAccountCheckout({ status: "active", metadata: { tier: "pro" } })).toBe(true);
  });

  it("does not start a second subscription for existing, unsettled or unknown Stripe states", () => {
    for (const status of [undefined, null, "", "active", "trialing", "past_due", "paused", "unpaid", "incomplete", "unknown"]) {
      expect(canStartNewAccountSubscription(status)).toBe(false);
      expect(subscriptionBlocksAccountCheckout({ status })).toBe(true);
    }
    expect(canStartNewAccountSubscription("canceled")).toBe(true);
    expect(canStartNewAccountSubscription("incomplete_expired")).toBe(true);
  });

  it("selects an eligible older Abo over a newer canceled record", () => {
    const now = Date.parse("2026-12-07T12:00:00Z");
    const canceled = { id: 2, status: "canceled" };
    const incumbent = { id: 1, status: "active", cancelAtPeriodEnd: true, currentPeriodEnd: "2026-12-20T12:00:00Z" };
    expect(chooseAccountSubscription([canceled, incumbent], now)?.id).toBe(1);
    expect(chooseAccountSubscription([canceled, { id: 3, status: "incomplete" }], now)?.id).toBe(3);
    expect(chooseAccountSubscription([canceled], now)?.id).toBe(2);
    expect(chooseAccountSubscription([], now)).toBeUndefined();
  });

  it("keeps checkout closed on missing status and unconfigured catalog", () => {
    const base = { statusKnown: true, subscriptionExists: false, catalogAvailable: true };
    expect(shouldOfferAccountCheckout(base)).toBe(true);
    expect(shouldOfferAccountCheckout({ ...base, statusKnown: false })).toBe(false);
    expect(shouldOfferAccountCheckout({ ...base, catalogAvailable: false })).toBe(false);
    expect(shouldOfferAccountCheckout({ ...base, subscriptionExists: true })).toBe(false);
    expect(shouldOfferAccountCheckout({ ...base, subscriptionExists: true, status: "past_due" })).toBe(false);
    expect(shouldOfferAccountCheckout({ ...base, subscriptionExists: true, status: "canceled" })).toBe(true);
  });
});
