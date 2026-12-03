/**
 * CyberSarah OS v5 — Produkt-/Katalog-Router (admin-only).
 *
 * catalog: Gesamtkatalog. sync: Ideen-Sync (Tageslauf-Sperre,
 * dryRun). createOffer: neues Angebot (immer draft).
 * evaluate: kommerzielle Bewertung.
 */
import { z } from "zod";

import { PRODUCT_CATALOG_KINDS } from "../lib/product-catalog-logic";
import { adminProcedure, router } from "./_core/trpc";
import { createCatalogOffer, evaluateOffer, listCatalog, syncCatalogFromIdeas } from "./product-catalog-service";

const kindEnum = z.enum(PRODUCT_CATALOG_KINDS);

export const productCatalogRouter = router({
  /** Gesamtkatalog: Offers + Affiliate-Produkte + Summary. */
  catalog: adminProcedure.query(() => listCatalog()),

  /** Sync aus versionierten Ideen (dryRun plant nur, force umgeht die Tages-Sperre). */
  sync: adminProcedure
    .input(
      z.object({
        maxPerRun: z.number().int().min(1).max(3).default(3),
        dryRun: z.boolean().default(true),
        force: z.boolean().default(false),
      }),
    )
    .mutation(({ ctx, input }) =>
      syncCatalogFromIdeas({ ...input, actorOpenId: ctx.user?.openId }),
    ),

  /** Neues Angebot anlegen — immer draft, niemals live. */
  createOffer: adminProcedure
    .input(
      z.object({
        kind: kindEnum,
        name: z.string().min(2).max(220),
        priceCents: z.number().int().min(0).max(100_000_000).optional(),
        marginPct: z.number().int().min(0).max(100).optional(),
        targetUrl: z.string().url().max(800).refine(value => { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password; }, "HTTPS ohne Zugangsdaten erforderlich").optional(),
      }),
    )
    .mutation(({ ctx, input }) => createCatalogOffer({ ...input, actorOpenId: ctx.user?.openId })),

  /** Kommerzielle Bewertung (reine Rechnung, keine DB). */
  evaluate: adminProcedure
    .input(
      z.object({
        priceCents: z.number().min(0),
        marginPct: z.number().min(0).max(100),
        conversionProbability: z.number().min(0).max(1),
        effortScore: z.number().min(0),
        riskScore: z.number().min(0),
        expectedReach: z.number().min(0),
      }),
    )
    .query(({ input }) => evaluateOffer(input)),
});
