/** Sprint 30 — Admin Router fuer Product Lifecycle. */
import { z } from "zod"; import { adminProcedure, router } from "./_core/trpc";
import { getProduct, listProducts, transitionProduct } from "./product-lifecycle-service";
export const productLifecycleRouter = router({
  list: adminProcedure.input(z.object({ limit: z.number().int().min(1).max(500).default(100) }).optional()).query(({ input }) => listProducts(input?.limit ?? 100)),
  get: adminProcedure.input(z.object({ id: z.number().int().positive() })).query(({ input }) => getProduct(input.id)),
  transition: adminProcedure.input(z.object({ id: z.number().int().positive(), to: z.string().min(1), approved: z.boolean().default(false) })).mutation(({ input }) => transitionProduct(input.id, input.to, input.approved)),
});
