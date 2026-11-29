/**
 * Free Router Hunter — tRPC-Router (nur Admin, keine Keys, keine LLM-Calls).
 * Liefert Status, Failover-Plan und Providerliste an die Admin-UI.
 */

import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import { getFailoverPlan, getHunterStatus } from "./free-router-hunter-service";

const taskTypeSchema = z.enum(["code", "reasoning", "ui", "chat"]);
const complexitySchema = z.enum(["light", "medium", "heavy"]);

export const freeRouterHunterRouter = router({
  /** Vollstaendiger Hunter-Status (Erkennung + Health + Failover + Summary). */
  status: adminProcedure.query(() => getHunterStatus()),
  /** Failover-Plan fuer TaskType/Komplexitaet (optional, Defaults chat/light). */
  failoverPlan: adminProcedure
    .input(z.object({ taskType: taskTypeSchema.optional(), complexity: complexitySchema.optional() }).optional())
    .query(({ input }) => getFailoverPlan(input?.taskType ?? "chat", input?.complexity ?? "light")),
  /** Providerliste inkl. Konfigurations- und Health-Status (ohne Keys). */
  providers: adminProcedure.query(() => getHunterStatus().providers),
});
