/**
 * Sprint 27 — Revenue Forecast Router (nur lesend, admin).
 */
import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import { getRevenueForecast } from "./revenue-forecast-service";

export const revenueForecastRouter = router({
  forecast: adminProcedure
    .input(z.object({ paidFromCalls: z.number().int().nonnegative().nullable().optional() }).optional())
    .query(async ({ input }) => getRevenueForecast(input?.paidFromCalls ?? null)),
});
