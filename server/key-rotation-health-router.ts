/**
 * Sprint 32 — Key Rotation Health Router (admin-only, keine Keys).
 * report: Health-Kategorien je Provider. rotationPlan: Kandidaten-Liste
 * (KEINE Rotation — der Plan muss manuell ausgefuehrt werden).
 */
import { adminProcedure, router } from "./_core/trpc";
import { getKeyHealthReport, runRotationCheck } from "./key-rotation-health-service";
export const keyRotationHealthRouter = router({
  report: adminProcedure.query(() => getKeyHealthReport()),
  rotationPlan: adminProcedure.query(() => runRotationCheck()),
});
