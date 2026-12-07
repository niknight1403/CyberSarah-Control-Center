import { describe, expect, it } from "vitest";
import { aiInfluenzaTeamRouter } from "../server/ai-influenza-team-router";
import {
  createAiInfluenzaGuestCheckoutSession,
  createAiInfluenzaPackageCheckoutSession,
} from "../server/billing";

describe("Anfragen sind keine Stripe-Käufe", () => {
  const anonymous = aiInfluenzaTeamRouter.createCaller({ user: null } as never);
  const signedIn = aiInfluenzaTeamRouter.createCaller({
    user: { id: 1, openId: "offline-fixture", role: "user", email: null },
  } as never);

  it.each(["growth", "elite"] as const)("blockiert %s in API und Stripe-Einstieg vor Seiteneffekten", async (packageId) => {
    await expect(anonymous.guestCheckout({ packageId })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: expect.stringMatching(/auf Anfrage/),
    });
    await expect(signedIn.checkout({ packageId })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: expect.stringMatching(/auf Anfrage/),
    });
    await expect(createAiInfluenzaGuestCheckoutSession({ packageId, orderId: "offline-fixture" })).rejects.toThrow("auf Anfrage");
    await expect(createAiInfluenzaPackageCheckoutSession({
      id: 1, email: null, name: null, stripeCustomerId: null, role: "user",
    }, packageId, "offline-fixture")).rejects.toThrow("auf Anfrage");
  });
});
