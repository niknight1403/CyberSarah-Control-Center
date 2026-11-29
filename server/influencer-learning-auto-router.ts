/**
 * Sprint 28 — Influencer Learning Auto Router.
 * GET = Plan lesen. POST refresh = Learning-States aktualisieren,
 * KEIN externes Publishing, kein Auto-Approve (admin-only).
 */
import { adminProcedure, router } from "./_core/trpc";
import { getLearningAutoPlan, refreshLearningAuto } from "./influencer-learning-auto-service";

export const influencerLearningAutoRouter = router({
  plan: adminProcedure.query(async () => getLearningAutoPlan()),
  refresh: adminProcedure.mutation(async () => refreshLearningAuto()),
});
