/**
 * CyberSarah OS v5 — Produkt-/Katalog-Service.
 *
 * Katalog-Update: liest revenue_offers + affiliate_products und plant
 * den Sync aus den versionierten Ideen (lib/product-ideas.ts).
 * Neue Produkte entstehen NUR als draft/awaiting_approval — niemals
 * live ohne menschliche Freigabe (Etappe 4). Fail-Closed ohne DB.
 */
import { TRPCError } from "@trpc/server";
import { desc, sql } from "drizzle-orm";

import { agentEvents, affiliateProducts, revenueJobs, revenueOffers } from "../drizzle/schema";
import { PRODUCT_IDEAS } from "../lib/product-ideas";
import { parseProductIdeas, type ProductIdea } from "../lib/product-autopilot-logic";
import {
  planCatalogSync,
  summarizeCatalog,
  validateCatalogInput,
  type ProductCatalogKind,
} from "../lib/product-catalog-logic";
import { evaluateCommercial, type CommercialInput } from "../lib/revenue-os-v2-logic";
import { getDb } from "./db";
import { upsertRevenueOffer } from "./revenue-os-v2";

const JOB_KIND = "catalog_sync";
const SYNC_KIND = "digital" as const;

/** Fail-Closed: ohne DB kein Katalog (PRECONDITION_FAILED). */
async function requireDb() {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Datenbank ist nicht konfiguriert. Produkt-Katalog nicht verfuegbar.",
    });
  }
  return db;
}
/** Gesamtkatalog: Offers + Affiliate-Produkte + Kennzahlen. */
export async function listCatalog() {
  const db = await requireDb();
  const [offers, affiliates] = await Promise.all([
    db.select().from(revenueOffers).orderBy(desc(revenueOffers.updatedAt)).limit(500),
    db.select().from(affiliateProducts).orderBy(desc(affiliateProducts.updatedAt)).limit(500),
  ]);
  return {
    offers,
    affiliates,
    summary: summarizeCatalog(offers, affiliates),
    generatedAt: new Date().toISOString(),
  };
}

/** Versionierte Ideen laden (kein Erfinden: nur lib/product-ideas.ts). */
function loadIdeas(): ProductIdea[] {
  return parseProductIdeas(PRODUCT_IDEAS);
}

/** Tages-Key fuer die Tageslauf-Sperre (wie product-autopilot). */
function dayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export type CatalogSyncOptions = {
  maxPerRun?: number;
  dryRun?: boolean;
  force?: boolean;
  actorOpenId?: string;
};

/**
 * Sync aus versionierten Ideen: legt pro geplanter Idee eine
 * revenue_offers-Zeile an (kind digital, status draft,
 * metadata {slug, source, awaitingApproval:true}).
 * dryRun plant nur. Tageslauf-Sperre per revenueJobs-dedupeKey.
 */
export async function syncCatalogFromIdeas(options: CatalogSyncOptions = {}) {
  const db = await requireDb();
  const dryRun = options.dryRun === true;
  const ideas = loadIdeas();
  const [offerRows, affiliateRows] = await Promise.all([
    db.select({ metadata: revenueOffers.metadata }).from(revenueOffers).limit(500),
    db.select({ slug: affiliateProducts.slug }).from(affiliateProducts).limit(500),
  ]);
  const existingSlugs = new Set<string>();
  for (const row of offerRows) {
    const slug = row.metadata?.slug ?? row.metadata?.ideaSlug;
    if (typeof slug === "string" && slug.trim()) existingSlugs.add(slug.trim().toLowerCase());
  }
  for (const row of affiliateRows) {
    if (row.slug?.trim()) existingSlugs.add(row.slug.trim().toLowerCase());
  }
  const plan = planCatalogSync({
    existingSlugs,
    ideas,
    maxPerRun: options.maxPerRun ?? 3,
  });
  const base = {
    ok: true as const,
    dryRun,
    ideas: ideas.length,
    toCreate: plan.toCreate.map((i) => i.slug),
    skipped: plan.skipped,
    created: [] as string[],
    detail: "",
  };
  if (dryRun) {
    return { ...base, detail: `Trockenlauf: ${base.toCreate.join(", ") || "nichts faellig"}` };
  }
  const key = `catalog-sync:${dayKey()}`;
  if (options.force !== true) {
    const [claimed] = await db
      .insert(revenueJobs)
      .values({ dedupeKey: key, kind: JOB_KIND, status: "running", payload: { startedAt: new Date().toISOString() } })
      .onConflictDoNothing()
      .returning({ id: revenueJobs.id });
    if (!claimed) return { ...base, ok: false, detail: "Tageslauf existiert bereits." };
  }

  const created: string[] = [];
  for (const idea of plan.toCreate) {
    try {
      await upsertRevenueOffer({
        kind: SYNC_KIND,
        name: idea.name,
        status: "draft",
        priceCents: idea.priceCents,
        metadata: {
          slug: idea.slug,
          source: "product-ideas",
          awaitingApproval: true,
          rationale: idea.rationale,
        },
      });
      created.push(idea.slug);
    } catch {
      // Einzelne Idee darf den Lauf nicht abbrechen; sie bleibt
      // beim naechsten Lauf faellig (kein Duplikat dank Slug).
    }
  }
  await db
    .insert(agentEvents)
    .values({
      agentKey: "revenue",
      eventType: "catalog_synced",
      actorOpenId: options.actorOpenId ?? null,
      payload: { created, skipped: plan.skipped.length, dryRun: false },
    })
    .catch(() => undefined);
  await db
    .update(revenueJobs)
    .set({ status: "completed", result: { created: created.length, skipped: plan.skipped.length }, updatedAt: new Date() })
    .where(sql`${revenueJobs.dedupeKey} = ${key}`);
  return { ...base, created, detail: `${created.length} angelegt (draft), ${plan.skipped.length} uebersprungen.` };
}

/**
 * Legt ein Angebot per Admin-Input an — immer als draft,
 * NIEMALS direkt active (Freigabe erst in Etappe 4).
 */
export async function createCatalogOffer(input: {
  kind: ProductCatalogKind;
  name: string;
  priceCents?: number;
  marginPct?: number;
  targetUrl?: string;
  actorOpenId?: string;
}) {
  await requireDb();
  const check = validateCatalogInput(input);
  if (!check.ok) {
    throw new TRPCError({ code: "BAD_REQUEST", message: check.error ?? "Ungueltiger Input." });
  }
  // upsertRevenueOffer kennt nur die Kern-Kinds; digistore24_product
  // faellt auf digital zurueck, der echte Kind bleibt in metadata.
  const offerKind = input.kind === "digital" || input.kind === "affiliate" || input.kind === "subscription" || input.kind === "b2b" || input.kind === "lead-magnet"
    ? input.kind
    : "digital";
  const row = await upsertRevenueOffer({
    kind: offerKind,
    name: input.name.trim(),
    status: "draft",
    priceCents: input.priceCents,
    marginPct: input.marginPct,
    targetUrl: input.targetUrl,
    metadata: { kind: input.kind, source: "admin", awaitingApproval: true, createdBy: input.actorOpenId ?? null },
  });
  return { offer: row, status: "draft" as const };
}

/** Kommerzielle Bewertung eines Angebots (delegiert an evaluateCommercial). */
export function evaluateOffer(input: CommercialInput) {
  return evaluateCommercial(input);
}

