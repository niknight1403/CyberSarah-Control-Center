/**
 * Sprint 33 — Push-Alerts Router (admin-only, nur In-App-Sicht).
 * KEIN externer Push-Versand hier — die Alerts sind die In-App-Ansicht.
 */
import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import { getAlerts, markAlertRead } from "./push-alerts-service";
export const pushAlertsRouter = router({
  alerts: adminProcedure.input(z.object({ limit: z.number().int().min(1).max(200).default(50) }).optional()).query(({ input }) => getAlerts(input?.limit ?? 50)),
  markRead: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(({ input }) => markAlertRead(input.id)),
});
