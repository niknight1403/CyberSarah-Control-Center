/**
 * CyberSarah OS v5 — Risk Audit Router (Sprint 22, admin-only).
 * audit: Kill-Switch/Approval-Audit aus agent_events.
 * drill: echter Kill-Switch-Drill (engage+disengage, mit Reason).
 */
import { z } from "zod";

import { adminProcedure, router } from "./_core/trpc";
import { getRiskAudit, runKillSwitchDrill } from "./risk-audit-service";

export const riskAuditRouter = router({
  audit: adminProcedure.query(() => getRiskAudit()),
  drill: adminProcedure
    .input(z.object({ reason: z.string().trim().min(3).max(500) }))
    .mutation(({ ctx, input }) =>
      runKillSwitchDrill({ reason: input.reason, actorOpenId: ctx.user?.openId }),
    ),
});
