/**
 * CyberSarah OS v5 — Router Health Router (Sprint 23, admin-only).
 * report: Health je Provider (ehrlich not-configured, ohne Keys).
 * failover: Failover-Plan je TaskType (chat/code/reasoning/ui).
 */
import { adminProcedure, router } from "./_core/trpc";
import { getRouterHealthReport, runFailoverCheck } from "./router-health-service";

export const routerHealthRouter = router({
  report: adminProcedure.query(() => getRouterHealthReport()),
  failover: adminProcedure.query(() => runFailoverCheck()),
});
