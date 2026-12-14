// Free Revenue Discovery – tRPC-Router (nur Admin).
// Prozeduren: run (Lauf starten), drafts (Entwürfe listen),
// status (Zählwerte), sources (freie Quellen anzeigen).
import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import {
  runFreeRevenueDiscovery,
  listFreeRevenueDrafts,
  getFreeRevenueStatus,
} from "./free-revenue-discovery-service";
import { FREE_REVENUE_SOURCES } from "../lib/free-revenue-discovery-logic";

export const freeRevenueDiscoveryRouter = router({
  run: adminProcedure
    .input(
      z
        .object({
          force: z.boolean().optional(),
          dryRun: z.boolean().optional(),
        })
        .optional(),
    )
    .mutation(async ({ input, ctx }) =>
      runFreeRevenueDiscovery({
        force: input?.force,
        dryRun: input?.dryRun,
        actorOpenId: (ctx as any)?.user?.openId,
      }),
    ),

  drafts: adminProcedure
    .input(z.object({ limit: z.number().min(1).max(100).optional() }).optional())
    .query(async ({ input }) => listFreeRevenueDrafts(input?.limit ?? 20)),

  status: adminProcedure.query(async () => getFreeRevenueStatus()),

  sources: adminProcedure.query(async () => FREE_REVENUE_SOURCES),
});

export default freeRevenueDiscoveryRouter;
