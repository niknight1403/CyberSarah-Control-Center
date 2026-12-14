import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { creatorDraftInput } from "../lib/creator-commercial-drafts";
import { protectedProcedure, router } from "./_core/trpc";
import {
  CreatorDraftError, generateCreatorCommercialDraft, listCreatorCommercialDrafts, transitionCreatorCommercialDraft,
} from "./creator-commercial-drafts-service";

const editorialProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Dieser Bereich ist für die Redaktion reserviert." });
  return next({ ctx });
});

export function requireHumanCreatorReviewer(user: object) {
  if ("apiKeyId" in user || "apiKeyScope" in user) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Diese Entscheidung erfordert eine angemeldete Redaktionsperson." });
  }
}

async function safe<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof CreatorDraftError) {
      if (error.code === "DRAFT_NOT_FOUND") throw new TRPCError({ code: "NOT_FOUND", message: "Entwurf nicht gefunden." });
      if (error.code === "DRAFT_CONFLICT") throw new TRPCError({ code: "CONFLICT", message: "Der Entwurf oder Auftrag wurde bereits geändert. Bitte neu laden." });
    }
    // Never echo SQL parameter values, briefings, or provider responses.
    throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "CREATOR_DRAFT_STORAGE_UNAVAILABLE" });
  }
}

export const creatorCommercialDraftsRouter = router({
  list: editorialProcedure.input(z.strictObject({ limit: z.number().int().min(1).max(100).default(30), beforeId: z.number().int().positive().optional() }))
    .query(({ input, ctx }) => safe(() => listCreatorCommercialDrafts(ctx.user.openId, input.limit, input.beforeId))),
  generate: editorialProcedure.input(creatorDraftInput)
    .mutation(({ input, ctx }) => safe(() => generateCreatorCommercialDraft(ctx.user.openId, input))),
  transition: editorialProcedure.input(z.strictObject({ id: z.number().int().positive(), action: z.enum(["approve", "reject", "export"]) }))
    .mutation(({ input, ctx }) => {
      requireHumanCreatorReviewer(ctx.user);
      return safe(() => transitionCreatorCommercialDraft(ctx.user.openId, input.id, input.action));
    }),
});
