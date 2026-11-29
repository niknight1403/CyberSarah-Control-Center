// Reach & Affinity Router – nur Admin-Zugriff.
import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import { getReachStatus, listReachOrders, runReachAutopilot } from "./reach-affinity-service";
import { buildReachPlan } from "../lib/reach-affinity-logic";
import { planInfluencerCampaign } from "../lib/influencer-reach-logic";

// Reach-Autopilot über Admin-Verfahren exponieren.
export const reachAffinityRouter = router({
  run: adminProcedure
    .input(z.object({ force: z.boolean().optional(), dryRun: z.boolean().optional() }).optional())
    .mutation(async ({ input, ctx }: any) => {
      return runReachAutopilot({ force: input?.force, dryRun: input?.dryRun, actorOpenId: ctx?.user?.openId });
    }),
  orders: adminProcedure
    .input(z.object({ limit: z.number().int().min(1).max(100).optional() }).optional())
    .query(async ({ input }: any) => listReachOrders(input?.limit ?? 20)),
  status: adminProcedure.query(async () => getReachStatus()),

  plan: adminProcedure
    .input(z.object({ product: z.string().min(1), goal: z.string().optional() }))
    .query(async ({ input }: any) => {
      // Plan über die Influencer-Kampagnenlogik erzeugen und Kill-Switch-Status anhängen.
      const campaign = planInfluencerCampaign(input.product, undefined as any);
      return { product: input.product, goal: input.goal ?? null, campaign, reachPlan: buildReachPlan({ killSwitchActive: false }) };
    }),
});