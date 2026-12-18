import { z } from "zod";
import { RD_KINDS, RD_SUPPORTED_RESEARCH } from "../lib/rd-lab-logic";
import { adminProcedure, router } from "./_core/trpc";
import { listRdHypotheses, requestRdReview, runRdCatalogCycle, runRdPluginCycle } from "./rd-lab-service";

export const rdLabRouter = router({
  listHypotheses: adminProcedure.input(z.object({ kind: z.enum(RD_KINDS).optional(), limit: z.number().int().min(1).max(40) }).strict())
    .query(({ input }) => listRdHypotheses(input)),
  triggerResearchCycle: adminProcedure.input(z.object({ focus: z.enum([...RD_SUPPORTED_RESEARCH, "plugin"]) }).strict())
    .mutation(({ input, ctx }) => input.focus === "plugin" ? runRdPluginCycle(ctx.user!.openId) : runRdCatalogCycle(ctx.user!.openId, input.focus)),
  requestReview: adminProcedure.input(z.object({ id: z.string().uuid() }).strict())
    .mutation(({ input, ctx }) => requestRdReview(input.id, ctx.user!.openId)),
});
