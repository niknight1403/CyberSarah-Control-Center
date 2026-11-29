/**
 * CyberSarah OS v5 — Ops Reporting Router (Sprint 25, admin-only).
 * report: Tages-/Wochen-Report aus revenueJobs + approvals.
 * scheduler: Scheduler-Status (letzter Lauf je Kind).
 */
import { z } from "zod";

import { adminProcedure, router } from "./_core/trpc";
import { getOpsReport, getSchedulerStatus } from "./ops-reporting-service";

export const opsReportingRouter = router({
  report: adminProcedure
    .input(z.object({ kind: z.enum(["daily", "weekly"]).default("daily") }))
    .query(({ input }) => getOpsReport(input.kind)),
  scheduler: adminProcedure.query(() => getSchedulerStatus()),
});
