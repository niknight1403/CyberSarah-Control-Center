import { beforeAll, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

const mocks = vi.hoisted(() => ({
  setStripeCustomerId: vi.fn(),
  upsertBillingSubscription: vi.fn(),
  getUserByStripeCustomerId: vi.fn(),
  syncAiInfluenzaSubscription: vi.fn(),
}));
vi.mock("../server/db", async (importOriginal) => ({
  ...await importOriginal<typeof import("../server/db")>(),
  setStripeCustomerId: mocks.setStripeCustomerId,
  upsertBillingSubscription: mocks.upsertBillingSubscription,
  getUserByStripeCustomerId: mocks.getUserByStripeCustomerId,
}));
vi.mock("../server/ai-influenza-stripe-sync", () => ({
  syncAiInfluenzaSubscription: mocks.syncAiInfluenzaSubscription,
  recordAiInfluenzaInvoice: vi.fn(),
}));

describe("separate Stripe account and service subscription flows", () => {
  beforeAll(() => {
    // The full suite shares workers: reload billing after installing this file's mocks.
    vi.resetModules();
  });
  it("writes an AI-service event only to the AI-service sync even with account metadata", async () => {
    const { syncStripeSubscription } = await import("../server/billing");
    const ai = { metadata: { businessUnit: "ai-influenza-team", cyberSarahUserId: "8" } } as unknown as Stripe.Subscription;
    await syncStripeSubscription(ai);
    expect(mocks.syncAiInfluenzaSubscription).toHaveBeenCalledWith(ai);
    expect(mocks.setStripeCustomerId).not.toHaveBeenCalled();
    expect(mocks.upsertBillingSubscription).not.toHaveBeenCalled();
  });

  it("still updates the account snapshot for a normal account subscription", async () => {
    mocks.syncAiInfluenzaSubscription.mockClear();
    const { syncStripeSubscription } = await import("../server/billing");
    const account = {
      id: "sub_fixture", status: "active", customer: "cus_fixture", metadata: { cyberSarahUserId: "8" },
      cancel_at_period_end: false,
      items: { data: [{ price: { id: "price_fixture" }, current_period_end: 1_800_000_000 }] },
    } as unknown as Stripe.Subscription;
    await syncStripeSubscription(account);
    expect(mocks.setStripeCustomerId).toHaveBeenCalledWith(8, "cus_fixture");
    expect(mocks.upsertBillingSubscription).toHaveBeenCalledWith(expect.objectContaining({
      userId: 8, stripeSubscriptionId: "sub_fixture", stripePriceId: "price_fixture", status: "active",
    }));
    expect(mocks.syncAiInfluenzaSubscription).not.toHaveBeenCalled();
  });
});
