/** Sprint 17 — Revenue Analytics, admin-tRPC. */
import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import { detectStalled, getRevenueAnalytics, listTopOffers } from "./revenue-analytics-service";
export const revenueAnalyticsRouter = router({
  analytics: adminProcedure.query(() => getRevenueAnalytics()),
  topOffers: adminProcedure.input(z.object({ limit: z.number().int().min(1).max(100).default(10) }).optional()).query(({ input }) => listTopOffers(input?.limit ?? 10)),
  stalled: adminProcedure.input(z.object({ limit: z.number().int().min(1).max(100).default(10), days: z.number().int().min(1).max(365).default(7) }).optional()).query(({ input }) => detectStalled(input?.limit ?? 10, input?.days ?? 7)),
});