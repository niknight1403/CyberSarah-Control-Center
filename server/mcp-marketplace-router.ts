/** Sprint 31 — Admin Router MCP Marketplace (read-only + Enable-Gate, keine Ausfuehrung). */
import { z } from "zod"; import { adminProcedure, router } from "./_core/trpc";
import { getMarketplaceServer, listMarketplace, setServerEnabled } from "./mcp-marketplace-service";
export const mcpMarketplaceRouter = router({
  list: adminProcedure.query(() => listMarketplace()),
  get: adminProcedure.input(z.object({ serverKey: z.string().min(1) })).query(({ input }) => getMarketplaceServer(input.serverKey)),
  setEnabled: adminProcedure.input(z.object({ serverKey: z.string().min(1), enabled: z.boolean(), approved: z.boolean().default(false) })).mutation(({ input }) => setServerEnabled(input.serverKey, input.enabled, input.approved)),
});
