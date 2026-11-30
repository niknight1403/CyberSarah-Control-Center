// server/influencer-order-automation-router.ts
import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import { createInfluencerOrder, getInfluencerOrderStatus, listInfluencerOrdersAutomation, runInfluencerOrderAutomation } from "./influencer-order-automation-service";

function actorOf(ctx: any): string | undefined { return ctx?.user?.openId ?? ctx?.user?.id ?? ctx?.openId ?? "admin"; }

export const influencerOrderAutomationRouter = router({
  run: adminProcedure.input(z.object({ force: z.boolean().optional(), dryRun: z.boolean().optional(), maxPerRun: z.number().int().min(1).max(50).optional() }).optional()).mutation(async ({ input, ctx }) => {
    return runInfluencerOrderAutomation({ force: input?.force ?? false, dryRun: input?.dryRun ?? false, maxPerRun: input?.maxPerRun, actorOpenId: actorOf(ctx) });
  }),
  create: adminProcedure.input(z.object({ customerNodeKey: z.string().min(1), packageId: z.string().min(1) })).mutation(async ({ input, ctx }) => {
    return createInfluencerOrder({ customerNodeKey: input.customerNodeKey, packageId: input.packageId, actorOpenId: actorOf(ctx) });
  }),
  orders: adminProcedure.input(z.object({ limit: z.number().int().min(1).max(200).optional() }).optional()).query(async ({ input }) => {
    return listInfluencerOrdersAutomation(input?.limit ?? 50);
  }),
  status: adminProcedure.query(async () => getInfluencerOrderStatus()),
});