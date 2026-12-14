/**
 * Human Approval Center — tRPC-Endpunkte (Etappe 4). Alle Endpunkte
 * admin-geschuetzt: queue/summary/pendingPosts (Queries) + decide
 * (einzige Mutation, nur approved/rejected, nur pending).
 */
import { z } from "zod";

import { adminProcedure, router } from "./_core/trpc";
import { APPROVAL_DECISIONS } from "../lib/human-approval-logic";
import {
  decideApproval,
  getApprovalSummary,
  listApprovalQueue,
  listPendingPosts,
} from "./human-approval-service";

export const humanApprovalRouter = router({
  /** Vollstaendige Queue (pending/decided + Counts) — Pending Post Queue + Budgets. */
  queue: adminProcedure
    .input(z.object({ limit: z.number().int().min(1).max(500).default(50) }).optional())
    .query(({ input }) => listApprovalQueue(input?.limit ?? 50)),

  /** Kennzahlen: totalPending/totalDecided/pendingByKind/oldestPendingAt. */
  summary: adminProcedure.query(getApprovalSummary),

  /** Ausstehende Posts: approvals kind=publishing, status=pending. */
  pendingPosts: adminProcedure
    .input(z.object({ limit: z.number().int().min(1).max(500).default(50) }))
    .query(({ input }) => listPendingPosts(input.limit)),

  /** Entscheidung treffen (human, explizit — kein Auto-Approve). */
  decide: adminProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        decision: z.enum(APPROVAL_DECISIONS),
      }),
    )
    .mutation(({ ctx, input }) => decideApproval({ ...input, actorOpenId: ctx.user?.openId })),
});
