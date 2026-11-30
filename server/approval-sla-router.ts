/** Sprint 21 — SLA-/BudgetGuard-Endpunkte, admin-geschuetzt. */
import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import { getBudgetGuard, getSlaReport, listOverdueApprovals } from "./approval-sla-service";

export const approvalSlaRouter = router({
  /** SLA-Report: pending, overdue, overdueByKind, oldestAgeDays. */
  sla: adminProcedure.query(getSlaReport),
  overdue: adminProcedure
    .input(z.object({ limit: z.number().int().min(1).max(500).default(50) }).optional())
    .query(({ input }) => listOverdueApprovals(input?.limit ?? 50)),
  budgetGuard: adminProcedure
    .input(z.object({ amountCents: z.number().int().min(0), limitCents: z.number().int().positive().optional() }))
    .query(({ input }) => getBudgetGuard(input.amountCents, input.limitCents)),
});
