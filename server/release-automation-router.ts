/**
 * Sprint 35 — Release Automation Router (admin-only, lesend).
 * prep: Release-Readiness aus gelesenen Config-Dateien (ohne DB).
 * releases: productReleaseEvents (ohne DB PRECONDITION_FAILED).
 */
import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import { getReleasePrep, listReleases } from "./release-automation-service";
export const releaseAutomationRouter = router({
  prep: adminProcedure.input(z.object({ versionName: z.string().optional() }).optional()).query(({ input }) => getReleasePrep(input?.versionName ?? null)),
  releases: adminProcedure.input(z.object({ limit: z.number().int().min(1).max(200).default(50) }).optional()).query(({ input }) => listReleases(input?.limit ?? 50)),
});
