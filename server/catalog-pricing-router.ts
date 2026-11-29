/**
 * CyberSarah OS v5 — Catalog Pricing Router (Sprint 24, admin-only).
 * proposals: Preis-Vorschlaege fuer draft-Offers (nur Empfehlung).
 * affiliateSync: lesender Affiliate-Sync-Plan + Audit-Event.
 */
import { adminProcedure, router } from "./_core/trpc";
import { proposeCatalogPrices, syncAffiliateCatalog } from "./catalog-pricing-service";

export const catalogPricingRouter = router({
  proposals: adminProcedure.query(() => proposeCatalogPrices()),
  affiliateSync: adminProcedure.mutation(({ ctx }) =>
    syncAffiliateCatalog({ actorOpenId: ctx.user?.openId }),
  ),
});
