/** Sprint 19 — Moderation-Endpunkte, admin-geschuetzt. */
import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import { getGraphAnalytics, listFlaggedMessages } from "./conversation-moderation-service";

export const conversationModerationRouter = router({
  /** Graph-Analytics: nodes, edges, avgConfidence, blocked/active. */
  analytics: adminProcedure.query(getGraphAnalytics),
  /** Geflaggte Nachrichten (Payload-Marker error/blocked), Limit 1..500. */
  flagged: adminProcedure
    .input(z.object({ limit: z.number().int().min(1).max(500).default(50) }).optional())
    .query(({ input }) => listFlaggedMessages(input?.limit ?? 50)),
});
