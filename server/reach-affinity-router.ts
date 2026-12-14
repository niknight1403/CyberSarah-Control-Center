import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import { getReachStatus, listReachOrders, runReachAutopilot } from "./reach-affinity-service";
import { planInfluencerCampaign } from "../lib/influencer-reach-logic";
export const reachAffinityRouter = router({
  run: adminProcedure.input(z.object({ force: z.boolean().optional(), dryRun: z.boolean().default(true) }).optional())
    .mutation(({ input, ctx }) => runReachAutopilot({ ...input, actorOpenId: ctx.user.openId })),
  orders: adminProcedure.input(z.object({ limit: z.number().int().min(1).max(100).optional() }).optional()).query(({ input }) => listReachOrders(input?.limit)),
  status: adminProcedure.query(getReachStatus),
  plan: adminProcedure.input(z.object({ product: z.string().trim().min(3).max(500), goal: z.enum(["aufmerksamkeit","wachstum","umsatz"]).default("wachstum") }))
    .query(({ input }) => ({ campaign: planInfluencerCampaign(input.product, input.goal), evidenceType: "projection" as const })),
});
