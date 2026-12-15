// Free Revenue Discovery – Service mit DB-Seiteneffekten.
// Schritte: Kill-Switch prüfen, Tageslauf sperren (revenueJobs), aus
// affiliateProducts + revenueOffers Kandidaten bilden, per
// buildFreeRevenuePlan bewerten, Top-Einträge als draftQueue- und
// revenueOffers-Entwürfe plus agent_events anlegen.
// Fail-closed: ohne DB wird PRECONDITION_FAILED geworfen, nie still weiter.
import { TRPCError } from "@trpc/server";
import { and, count, desc, eq, like, or, sql } from "drizzle-orm";
import { getDb } from "./db";
import {
  affiliateProducts,
  revenueOffers,
  draftQueue,
  agentEvents,
  revenueJobs,
  agents,
} from "../drizzle/schema";
import {
  buildFreeRevenuePlan,
  validateFreeRevenueRun,
} from "../lib/free-revenue-discovery-logic";
import { buildOpportunityDraft, opportunityDedupeKey, type OpportunityCandidate } from "../lib/revenue-discovery-logic";

/** Dedupe-Präfix/Kind, an dem Drafts als Free-Discovery erkannt werden. */
export const FREE_REVENUE_DEDUPE_PREFIX = "discovery:free:";
const freeDraftFilter = () => or(like(draftQueue.dedupeKey, "discovery:free:%"), like(draftQueue.dedupeKey, "discovery:discovery:%"));
/** Event-Typ für agent_events. */
export const FREE_REVENUE_EVENT_KIND = "free_revenue_discovery";

function todayKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10); // YYYY-MM-DD (UTC)
}

function jobDedupeKey(now: Date = new Date()): string {
  return `free-revenue-discovery:${todayKey(now)}`;
}

/** Kill-Switch: Agent "risk" mit Status blocked stoppt den Lauf (CONFLICT). */
async function assertNotBlocked(db: any): Promise<void> {
  const rows = await db
    .select({ key: (agents as any).key, status: (agents as any).status })
    .from(agents)
    .where(and(eq(agents.key, "risk"), eq(agents.status, "blocked")))
    .limit(1);
  if (rows.length > 0) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "Risk agent is blocked – free revenue discovery disabled (kill-switch)",
    });
  }
}

/** Catalogue evidence is not a sales forecast. */
export function planFreeCatalogue(products: readonly {
  slug: string; title: string; score: number | null;
  commissionPercent: number | null; platform: string;
}[]) {
  const candidates: OpportunityCandidate[] = products.filter(p =>
    !!p.slug.trim() && !!p.title.trim() &&
    p.score !== null && Number.isFinite(p.score) && p.score >= 0 && p.score <= 100 &&
    p.commissionPercent !== null && Number.isFinite(p.commissionPercent) &&
    p.commissionPercent > 0 && p.commissionPercent <= 100
  ).map(p => ({
    source: "affiliate-catalog", hub: "affiliate", subject: p.slug,
    title: p.title, revenuePath: "Affiliate-Provision über " + p.platform,
    integrationStep: "Aktiven Produktlink und Konditionen prüfen; Empfehlung als Entwurf vorbereiten.",
    signals: { demand: p.score!, fit: 50, margin: p.commissionPercent!, ease: 70, safety: 50 },
    evidenceComplete: true,
    evidenceNotes: ["Katalogscore " + p.score, "Provision " + p.commissionPercent + "%"],
  }));
  return buildFreeRevenuePlan({ candidates });
}

export async function runFreeRevenueDiscovery(input?: {
  force?: boolean;
  dryRun?: boolean;
  actorOpenId?: string;
}) {
  const validation = validateFreeRevenueRun(input);
  if (!validation.ok) {
    throw new TRPCError({ code: "BAD_REQUEST", message: validation.error });
  }
  const db = await getDb();
  if (!db) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Database connection is not available" });
  }
  const now = new Date();
  const dryRun = input?.dryRun === true;
  await assertNotBlocked(db);
  const products = await db.select({
    slug: affiliateProducts.slug, title: affiliateProducts.title,
    score: affiliateProducts.score, commissionPercent: affiliateProducts.commissionPercent,
    platform: affiliateProducts.platform,
  }).from(affiliateProducts).orderBy(desc(affiliateProducts.score)).limit(200);
  const plan = planFreeCatalogue(products);
  const ranked = plan.candidates;
  const result = { dryRun, created: { drafts: 0, offers: 0, events: 0, job: 0 },
    summary: plan.summary, candidates: ranked };
  if (dryRun) return result;

  return db.transaction(async tx => {
    await assertNotBlocked(tx);
    const jobKey = jobDedupeKey(now);
    const claimed = await tx.insert(revenueJobs).values({
      kind: FREE_REVENUE_EVENT_KIND, status: "running", dedupeKey: jobKey,
      payload: { candidates: ranked.length, summary: plan.summary },
    }).onConflictDoNothing({ target: revenueJobs.dedupeKey }).returning({ id: revenueJobs.id });
    if (!claimed.length && input?.force !== true) {
      throw new TRPCError({ code: "CONFLICT", message: "Free revenue discovery already ran today" });
    }
    result.created.job = claimed.length;
    for (const candidate of ranked.slice(0, 4)) {
      const key = opportunityDedupeKey(candidate, todayKey(now));
      const dedupeKey = "discovery:free:" + key.slice("discovery:".length);
      const legacyKey = "discovery:" + key;
      const existing = await tx.select({ id: draftQueue.id }).from(draftQueue)
        .where(or(eq(draftQueue.dedupeKey, dedupeKey), eq(draftQueue.dedupeKey, legacyKey))).limit(1);
      if (existing.length) continue;
      const draft = buildOpportunityDraft(candidate);
      const inserted = await tx.insert(draftQueue).values({
        kind: "idea", title: draft.title, payload: { ...draft.payload, candidate,
          verdict: candidate.verdict, score: candidate.score, source: "free-revenue-discovery" },
        status: "pending", createdBy: "free-revenue-discovery", dedupeKey,
      }).onConflictDoNothing({ target: draftQueue.dedupeKey }).returning({ id: draftQueue.id });
      if (!inserted.length) continue;
      result.created.drafts += 1;
      await tx.insert(revenueOffers).values({
        name: candidate.title.slice(0, 220), kind: "affiliate", status: "draft",
        metadata: { source: "free-revenue-discovery", awaitingApproval: true, dedupeKey,
          verdict: candidate.verdict },
      });
      result.created.offers += 1;
      await tx.insert(agentEvents).values({
        agentKey: "revenue", eventType: FREE_REVENUE_EVENT_KIND,
        actorOpenId: input?.actorOpenId ?? null, payload: { dedupeKey, verdict: candidate.verdict },
      });
      result.created.events += 1;
    }
    // Only the transaction that claimed the daily job owns its receipt.
    // Forced replays can still create independently deduplicated drafts, but
    // must not replace the original completion receipt with replay deltas.
    if (claimed.length > 0) {
      await tx.update(revenueJobs).set({ status: "completed", updatedAt: new Date(),
        result: { created: result.created, summary: plan.summary } }).where(eq(revenueJobs.id, claimed[0].id));
    }
    return result;
  });
}

/** Entwürfe der Free Revenue Discovery (dedupeKey LIKE discovery:%), neueste zuerst. */
export async function listFreeRevenueDrafts(limit: number = 20) {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Database connection is not available" });
  }
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit) || 20));
  return db
    .select()
    .from(draftQueue)
    .where(freeDraftFilter())
    .orderBy(desc((draftQueue as any).id))
    .limit(safeLimit);
}

/** Zählwerte für Statusansicht: Drafts, Offers, Jobs, Events. */
export async function getFreeRevenueStatus() {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Database connection is not available" });
  }
  const [drafts, offers, jobs, events] = await Promise.all([
    db.select({ value: count() }).from(draftQueue).where(freeDraftFilter()),
    db.select({ value: count() }).from(revenueOffers).where(sql`${revenueOffers.metadata}->>'source' = 'free-revenue-discovery'`),
    db.select({ value: count() }).from(revenueJobs).where(eq((revenueJobs as any).kind, FREE_REVENUE_EVENT_KIND)),
    db.select({ value: count() }).from(agentEvents).where(eq((agentEvents as any).eventType, FREE_REVENUE_EVENT_KIND)),
  ]);
  return {
    drafts: drafts[0]?.value ?? 0,
    offers: offers[0]?.value ?? 0,
    jobs: jobs[0]?.value ?? 0,
    events: events[0]?.value ?? 0,
    todayDedupeKey: jobDedupeKey(new Date()),
  };
}
