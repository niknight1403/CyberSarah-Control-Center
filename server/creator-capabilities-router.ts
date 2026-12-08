import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "./_core/trpc";
import {
  creatorCapabilityManifestSchema,
  creatorToolInputSchema,
  listCreatorCapabilities,
  runCreatorTool,
} from "./creator-capability-registry";
import { CapabilitySyncError } from "./creator-capability-sync";
import { creatorCapabilitySync } from "./creator-capability-sync-store";

// Creator previews may contain business inputs. Keep all access admin-only,
// and inherit the standard mutation guard for read-scoped API keys.
const creatorAdmin = protectedProcedure.use(({ ctx, next }) => {
  if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
  return next();
});
const generation = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1);

async function syncOperation<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof CapabilitySyncError)) {
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "CREATOR_CAPABILITY_UNAVAILABLE" });
    }
    const code = error.code === "CONFLICT" || error.code === "NO_ROLLBACK"
      ? "CONFLICT"
      : error.code === "INVALID_MANIFEST" ? "BAD_REQUEST" : "SERVICE_UNAVAILABLE";
    throw new TRPCError({ code, message: error.code });
  }
}

export const creatorCapabilitiesRouter = router({
  list: creatorAdmin.query(() => syncOperation(async () => {
    const state = await creatorCapabilitySync.read();
    return { ...state, catalog: listCreatorCapabilities(state.active) };
  })),
  activate: creatorAdmin.input(z.object({
    manifest: creatorCapabilityManifestSchema,
    expectedGeneration: generation,
  }).strict()).mutation(({ input }) =>
    syncOperation(() => creatorCapabilitySync.activate(input.manifest, input.expectedGeneration))),
  rollback: creatorAdmin.input(z.object({ expectedGeneration: generation }).strict())
    .mutation(({ input }) => syncOperation(() => creatorCapabilitySync.rollback(input.expectedGeneration))),
  execute: creatorAdmin.input(z.object({
    expectedGeneration: generation,
    packId: z.string().min(1).max(80),
    tool: creatorToolInputSchema,
  }).strict()).mutation(({ input }) => syncOperation(async () => {
    const state = await creatorCapabilitySync.read();
    if (state.generation !== input.expectedGeneration) {
      return { ok: false, code: "STALE_GENERATION" } as const;
    }
    return runCreatorTool(state.active, input.packId, input.tool);
  })),
});
