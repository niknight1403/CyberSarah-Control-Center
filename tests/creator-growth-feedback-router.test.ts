import { describe, expect, it } from "vitest";
import type { TrpcContext } from "../server/_core/context";
import { growthNetworkRouter } from "../server/growth-network-router";

const cohort = { impressions: 1200, clicks: 75, leads: 12, purchases: 3, averageOrderCents: 1990 };

function caller(role: "admin" | "user" | null) {
  return growthNetworkRouter.createCaller({
    user: role ? { role, openId: "creator-owner" } : null,
    req: { headers: {} }, res: { locals: {} },
  } as TrpcContext);
}

describe("creator loop API gates", () => {
  it("protects persisted-feedback and PAPER endpoints for admins only", async () => {
    await expect(caller(null).creatorFeedback()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller("user").creatorFeedback()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller(null).paperFunnelPreview(cohort)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller("user").paperFunnelPreview(cohort)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("returns explicitly PAPER, and rejects invalid cohort relationships and unknown fields", async () => {
    const admin = caller("admin");
    await expect(admin.paperFunnelPreview(cohort)).resolves.toMatchObject({
      mode: "PAPER", countedInLive: false, simulatedRevenueCents: 5970, externalActionsExecuted: 0,
    });
    await expect(admin.paperFunnelPreview({ ...cohort, clicks: 1300 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(admin.paperFunnelPreview({ ...cohort, mode: "LIVE" } as typeof cohort)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
