/** Sprint 20 — Decision-Workflow-Endpunkte, admin-geschuetzt. */
import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import { DECISION_WORKFLOW } from "../lib/decision-workflow-logic";
import { KNOWLEDGE_KINDS } from "../lib/decision-knowledge-logic";
import { getDecisionWorkflow, importKnowledge, updateDecisionWorkflow } from "./decision-workflow-service";

export const decisionWorkflowRouter = router({
  /** Workflow: byStatus, pendingReview, ROI-Kennzahlen. */
  workflow: adminProcedure.query(getDecisionWorkflow),
  /** Wissen importieren (Titel 3..220, Content 1..20000). */
  importKnowledge: adminProcedure
    .input(z.object({ kind: z.enum(KNOWLEDGE_KINDS), title: z.string().trim().min(3).max(220), content: z.string().trim().min(1).max(20000), tags: z.array(z.string().trim().min(1).max(60)).max(20).optional(), confidence: z.number().min(0).max(1).optional() }))
    .mutation(({ ctx, input }) => importKnowledge({ ...input, actorOpenId: ctx.user?.openId })),
  /** Status-Uebergang — nur erlaubte Uebergaenge, kein Auto-Approve. */
  transition: adminProcedure
    .input(z.object({ id: z.number().int().positive(), to: z.enum(DECISION_WORKFLOW) }))
    .mutation(({ ctx, input }) => updateDecisionWorkflow({ ...input, actorOpenId: ctx.user?.openId })),
});
