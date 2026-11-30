/** Sprint 29 — Admin Router Publishing Scheduler (read-only Planung, kein Dispatch). */
import { z } from "zod"; import { adminProcedure, router } from "./_core/trpc";
import { getSchedule, listDueJobs } from "./publishing-scheduler-service";
export const publishingSchedulerRouter = router({
  schedule: adminProcedure.input(z.object({ at: z.string().datetime().optional() }).optional()).query(({ input }) => getSchedule(input?.at ? new Date(input.at) : new Date())),
  dueJobs: adminProcedure.query(() => listDueJobs()),
});
