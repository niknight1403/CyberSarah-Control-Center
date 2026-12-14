/**
 * Revenue-Fachmodule — tRPC-Endpunkte (OS v5).
 * Alle Endpunkte sind admin-geschuetzt; overview/metrics sind Queries,
 * recordMetric/analyze sind Mutationen mit Zod-Validierung.
 */
import { z } from "zod";

import { adminProcedure, router } from "./_core/trpc";
import {
  analyzeModule,
  listRevenueMetrics,
  recordRevenueMetric,
  revenueModulesOverview,
} from "./revenue-modules-service";
import { REVENUE_MODULE_KEYS } from "../lib/revenue-modules-logic";

const moduleSchema = z.enum(REVENUE_MODULE_KEYS);

export const revenueModulesRouter = router({
  /** Kombinierte Overview aller Fachmodule (fail-closed, wirft nicht hart). */
  overview: adminProcedure.query(revenueModulesOverview),

  /** Letzte revenue_metrics-Kennzahlen. */
  metrics: adminProcedure
    .input(z.object({ limit: z.number().int().min(1).max(200).default(50) }))
    .query(({ input }) => listRevenueMetrics(input.limit)),

  /** Kennzahl idempotent speichern (ohne DB: PRECONDITION_FAILED). */
  recordMetric: adminProcedure
    .input(
      z.object({
        metricKey: z.string().trim().min(1).max(120),
        valueCents: z.number().int().nullable().optional(),
        value: z.number().nullable().optional(),
        period: z.string().trim().min(1).max(24).optional(),
        metadata: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .mutation(({ input }) => recordRevenueMetric(input, null, null)),

  /** Reine Modul-Analyse ohne DB (deterministische Logik-Funktion). */
  analyze: adminProcedure
    .input(
      z.object({
        module: moduleSchema,
        metrics: z.record(z.string(), z.unknown()),
      }),
    )
    .mutation(({ input }) => analyzeModule(input, null, null)),
});
