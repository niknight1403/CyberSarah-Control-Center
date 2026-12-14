/** Sprint 18 — Factory Publishing, admin-tRPC. */
import { z } from "zod";
import { adminProcedure, router } from "./_core/trpc";
import { getPublishingOps, listPublishingOpsQueue } from "./factory-publishing-service";
export const factoryPublishingRouter = router({
  ops: adminProcedure.query(() => getPublishingOps()),
  queue: adminProcedure.input(z.object({ limit: z.number().int().min(1).max(200).default(50) }).optional()).query(({ input }) => listPublishingOpsQueue(input?.limit ?? 50)),
});