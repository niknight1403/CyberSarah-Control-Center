/** Sprint 16 — Mission Templates, admin-tRPC. */
import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import { advanceMissionProgress, createMissionFromTemplate, listMissionProgress, listMissionTemplates } from "./mission-templates-service";

const templateKey = z.enum(["growth", "content", "revenue", "launch"]);
export const missionTemplatesRouter = router({
  templates: adminProcedure.query(() => listMissionTemplates()),
  createFromTemplate: adminProcedure
    .input(z.object({ templateKey, goal: z.string().trim().min(1).max(500).optional(), audience: z.string().trim().max(500).optional(), offer: z.string().trim().max(500).optional() }))
    .mutation(({ ctx, input }) => createMissionFromTemplate({ ...input, actorOpenId: ctx.user?.openId })),
  progress: adminProcedure
    .input(z.object({ id: z.number().int().positive().optional(), limit: z.number().int().min(1).max(200).optional() }).optional())
    .mutation(async ({ ctx, input }) => {
      if (input?.id) return advanceMissionProgress(input.id, ctx.user?.openId);
      return listMissionProgress(input?.limit ?? 50);
    }),
});