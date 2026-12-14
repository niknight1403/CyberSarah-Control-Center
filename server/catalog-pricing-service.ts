/**
 * CyberSarah OS v5 — Catalog Pricing Service (Sprint 24).
 * proposeCatalogPrices(): revenueOffers (nur draft) je Offer evaluiert.
 * syncAffiliateCatalog(): affiliateProducts nur lesend + agent_events
 * (revenue, affiliate_synced). KEIN Schreiben extern.
 * Ohne DB: PRECONDITION_FAILED. Keine erfundenen Zahlen.
 */
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";

import { agentEvents, affiliateProducts, revenueOffers } from "../drizzle/schema";
import { buildAffiliateSyncPlan, proposePrice } from "../lib/catalog-pricing-logic";
import { getDb } from "./db";

async function requireDb() {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Datenbank ist nicht konfiguriert. Catalog Pricing nicht verfuegbar.",
    });
  }
  return db;
}

const DEFAULTS = { marginPct: 50, conversionProbability: 0.05, effortScore: 5, riskScore: 20, expectedReach: 1000 };

export async function proposeCatalogPrices() {
  const db = await requireDb();
  const offers = await db
    .select()
    .from(revenueOffers)
    .where(eq(revenueOffers.status, "draft"))
    .limit(200);
  const proposals = offers.map((offer) => {
    const meta = (offer.metadata ?? {}) as Record<string, unknown>;
    const proposal = proposePrice({
      currentCents: offer.priceCents ?? 0,
      marginPct: offer.marginPct ?? DEFAULTS.marginPct,
      conversionProbability:
        typeof meta.conversionProbability === "number" ? meta.conversionProbability : DEFAULTS.conversionProbability,
      effortScore: typeof meta.effortScore === "number" ? meta.effortScore : DEFAULTS.effortScore,
      riskScore: typeof meta.riskScore === "number" ? meta.riskScore : DEFAULTS.riskScore,
      expectedReach: typeof meta.expectedReach === "number" ? meta.expectedReach : DEFAULTS.expectedReach,
    });
    return { offerId: offer.id, name: offer.name, kind: offer.kind, ...proposal };
  });
  return { proposals, generatedAt: new Date().toISOString() };
}


/**
 * Affiliate-Sync (nur lesend): liest affiliateProducts, plant den Sync
 * gegen bekannte Slugs (hier: alle DB-Slugs = skipped, da Plan lesend
 * bleibt) und schreibt EIN agent_events-Audit (revenue/affiliate_synced).
 * KEIN externer Schreibzugriff, kein Upsert.
 */
export async function syncAffiliateCatalog(options: { actorOpenId?: string; knownSlugs?: string[] } = {}) {
  const db = await requireDb();
  const products = await db
    .select({ slug: affiliateProducts.slug, title: affiliateProducts.title, platform: affiliateProducts.platform })
    .from(affiliateProducts)
    .limit(500);
  const known = options.knownSlugs ?? products.map((p) => p.slug);
  const plan = buildAffiliateSyncPlan({ products, existingSlugs: known });
  await db.insert(agentEvents).values({
    agentKey: "revenue",
    eventType: "affiliate_synced",
    actorOpenId: options.actorOpenId ?? null,
    payload: { total: products.length, toSync: plan.toSync.length, skipped: plan.skipped.length, readOnly: true },
  });
  return { plan, total: products.length, readOnly: true, generatedAt: new Date().toISOString() };
}

