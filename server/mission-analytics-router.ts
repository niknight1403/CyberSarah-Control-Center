/**
 * Sprint 26 — Mission Analytics Router (nur lesend, admin).
 */
import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import { getMissionAnalytics, predictMission } from "./mission-analytics-service";

export const missionAnalyticsRouter = router({
  overview: adminProcedure
    .input(z.object({ stalledDays: z.number().int().min(1).max(90).default(7) }).optional())
    .query(async ({ input }) => getMissionAnalytics(input?.stalledDays ?? 7)),
  predict: adminProcedure
    .input(z.object({ missionId: z.number().int().positive() }))
    .query(async ({ input }) => predictMission(input.missionId)),
});
