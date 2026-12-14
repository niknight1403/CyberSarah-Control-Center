import { TRPCError } from "@trpc/server";
import { desc, eq, sql } from "drizzle-orm";
import { agentEvents, affiliateProducts, revenueJobs, revenueOffers } from "../drizzle/schema";
import { PRODUCT_IDEAS } from "../lib/product-ideas";
import { parseProductIdeas } from "../lib/product-autopilot-logic";
import { planCatalogSync, summarizeCatalog, validateCatalogInput, type ProductCatalogKind } from "../lib/product-catalog-logic";
import { evaluateCommercial, type CommercialInput } from "../lib/revenue-os-v2-logic";
import { getDb } from "./db";

async function requireDb() {
  const db = process.env.DATABASE_URL ? await getDb() : null;
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Produktkatalog: Datenbank nicht verfuegbar." });
  return db;
}

export async function listCatalog() {
  const db = await requireDb();
  const [offers, affiliates] = await Promise.all([
    db.select().from(revenueOffers).orderBy(desc(revenueOffers.updatedAt)).limit(501),
    db.select().from(affiliateProducts).orderBy(desc(affiliateProducts.updatedAt)).limit(501),
  ]);
  const truncated = offers.length > 500 || affiliates.length > 500;
  return { offers: offers.slice(0, 500), affiliates: affiliates.slice(0, 500),
    summary: summarizeCatalog(offers.slice(0, 500), affiliates.slice(0, 500)), truncated,
    generatedAt: new Date().toISOString() };
}

export type CatalogSyncOptions = { maxPerRun?: number; dryRun?: boolean; force?: boolean; actorOpenId?: string };
export async function syncCatalogFromIdeas(options: CatalogSyncOptions = {}) {
  const db = await requireDb();
  return syncCatalogFromIdeasDb(db, options);
}
export async function syncCatalogFromIdeasDb(db: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "transaction">, options: CatalogSyncOptions = {}) {
  const dryRun = options.dryRun !== false;
  if (!dryRun && !options.actorOpenId?.trim()) throw new TRPCError({ code: "BAD_REQUEST", message: "Admin-Kontext fehlt." });
  const ideas = parseProductIdeas(PRODUCT_IDEAS);
  return db.transaction(async tx => {
    // All catalog sync callers serialize before reading existing slugs.
    if (!dryRun) await tx.execute(sql`SELECT pg_advisory_xact_lock(84042)`);
    const [offerRows, affiliateRows] = await Promise.all([
      tx.select({ metadata: revenueOffers.metadata }).from(revenueOffers),
      tx.select({ slug: affiliateProducts.slug }).from(affiliateProducts),
    ]);
    const existing = new Set<string>();
    for (const row of offerRows) {
      const slug = row.metadata?.slug ?? row.metadata?.ideaSlug;
      if (typeof slug === "string") existing.add(slug.trim().toLowerCase());
    }
    for (const row of affiliateRows) existing.add(row.slug.trim().toLowerCase());
    const plan = planCatalogSync({ existingSlugs: existing, ideas, maxPerRun: options.maxPerRun ?? 3 });
    const base = { ok: true, dryRun, ideas: ideas.length, toCreate: plan.toCreate.map(i => i.slug), skipped: plan.skipped, created: [] as string[], detail: "" };
    if (dryRun) return { ...base, detail: "Nur Planung; keine Daten geschrieben." };
    const key = "catalog-sync:" + new Date().toISOString().slice(0, 10);
    const [claimed] = await tx.insert(revenueJobs).values({ dedupeKey: key, kind: "catalog_sync", status: "running" })
      .onConflictDoNothing().returning({ id: revenueJobs.id });
    if (!claimed) return { ...base, ok: false, detail: "Tageslauf existiert bereits; force umgeht die Sicherheit nicht." };
    const created: string[] = [];
    for (const idea of plan.toCreate) {
      await tx.insert(revenueOffers).values({ kind: "digital", name: idea.name, status: "draft", priceCents: idea.priceCents,
        metadata: { slug: idea.slug, source: "product-ideas", awaitingApproval: true, interval: idea.interval, rationale: idea.rationale } });
      created.push(idea.slug);
    }
    await tx.insert(agentEvents).values({ agentKey: "revenue", eventType: "catalog_synced",
      actorOpenId: options.actorOpenId, payload: { created, skipped: plan.skipped.length } });
    await tx.update(revenueJobs).set({ status: "completed", result: { created, skipped: plan.skipped.length }, updatedAt: new Date() })
      .where(eq(revenueJobs.id, claimed.id));
    return { ...base, created, detail: created.length + " Entwuerfe angelegt; keine Live-Produkte." };
  });
}
export async function createCatalogOffer(input: { kind: ProductCatalogKind; name: string; priceCents?: number; marginPct?: number; targetUrl?: string; actorOpenId?: string }) {
  const db = await requireDb();
  const check = validateCatalogInput(input);
  if (!check.ok || !input.actorOpenId?.trim()) throw new TRPCError({ code: "BAD_REQUEST", message: check.error ?? "Admin-Kontext fehlt." });
  if (input.targetUrl) {
    const url = new URL(input.targetUrl);
    if (url.protocol !== "https:" || url.username || url.password) throw new TRPCError({ code: "BAD_REQUEST", message: "Ungueltige Ziel-URL." });
  }
  return db.transaction(async tx => {
    const [offer] = await tx.insert(revenueOffers).values({ kind: input.kind === "digistore24_product" ? "digital" : input.kind,
      name: input.name.trim(), priceCents: input.priceCents, marginPct: input.marginPct, targetUrl: input.targetUrl,
      status: "draft", metadata: { kind: input.kind, source: "admin", awaitingApproval: true, createdBy: input.actorOpenId } }).returning();
    if (!offer) throw new Error("Angebot konnte nicht gespeichert werden.");
    await tx.insert(agentEvents).values({ agentKey: "revenue", eventType: "catalog_draft_created", actorOpenId: input.actorOpenId, payload: { offerId: offer.id } });
    return { offer, status: "draft" as const };
  });
}
export function evaluateOffer(input: CommercialInput) {
  return { ...evaluateCommercial(input), evidenceType: "projection" as const };
}
