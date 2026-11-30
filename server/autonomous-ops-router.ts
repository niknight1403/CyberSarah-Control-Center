/**
 * CyberSarah OS v5 — Autonomous Ops Router (admin-only).
 *
 * run: autonomer Tageslauf (force/dryRun). runs: letzte Laeufe.
 * status: Zaehler + Kill-Switch + Plan. Kein Auto-Approve hier.
 */
import { z } from "zod";

import { adminProcedure, router } from "./_core/trpc";
import { getOpsStatus, listOpsRuns, runAutonomousOps } from "./autonomous-ops-service";

export const autonomousOpsRouter = router({
  run: adminProcedure
    .input(
      z.object({
        force: z.boolean().default(false),
        dryRun: z.boolean().default(false),
      }),
    )
    .mutation(({ ctx, input }) =>
      runAutonomousOps({ ...input, actorOpenId: ctx.user?.openId }),
    ),
  runs: adminProcedure
    .input(z.object({ limit: z.number().int().min(1).max(100).default(20) }))
    .query(({ input }) => listOpsRuns(input.limit)),
  status: adminProcedure.query(() => getOpsStatus()),
});
