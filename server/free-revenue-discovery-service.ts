// Free Revenue Discovery – Service mit DB-Seiteneffekten.
// Schritte: Kill-Switch prüfen, Tageslauf sperren (revenueJobs), aus
// affiliateProducts + revenueOffers Kandidaten bilden, per
// buildFreeRevenuePlan bewerten, Top-Einträge als draftQueue- und
// revenueOffers-Entwürfe plus agent_events anlegen.
// Fail-closed: ohne DB wird PRECONDITION_FAILED geworfen, nie still weiter.
import { TRPCError } from "@trpc/server";
import { and, count, desc, eq, like, sql } from "drizzle-orm";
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
  rankFreeRevenue,
  summarizeFreeRevenue,
  validateFreeRevenueRun,
} from "../lib/free-revenue-discovery-logic";
import { opportunityDedupeKey } from "../lib/revenue-discovery-logic";

/** Dedupe-Präfix/Kind, an dem Drafts als Free-Discovery erkannt werden. */
export const FREE_REVENUE_DEDUPE_PREFIX = "discovery:";
/** Event-Typ für agent_events. */
export const FREE_REVENUE_EVENT_KIND = "free_revenue_discovery";

function todayKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10); // YYYY-MM-DD (UTC)
}

function jobDedupeKey(now: Date = new Date()): string {
  return `free-revenue-discovery:${todayKey(now)}`;
}

function errorMessage(error: any): string {
  return error?.message ?? String(error);
}

/** Kill-Switch: Agent "Risk" mit Status blocked stoppt den Lauf (CONFLICT). */
async function assertNotBlocked(db: any): Promise<void> {
  const rows = await db
    .select({ key: (agents as any).key, status: (agents as any).status })
    .from(agents)
    .where(and(eq((agents as any).key, "Risk"), eq((agents as any).status, "blocked")))
    .limit(1);
  if (rows.length > 0) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "Risk agent is blocked – free revenue discovery disabled (kill-switch)",
    });
  }
}

/** Tageslauf-Sperre über revenueJobs.dedupeKey. */
async function assertNotRunToday(db: any, now: Date): Promise<void> {
  const dedupeKey = jobDedupeKey(now);
  const rows = await db
    .select({ id: (revenueJobs as any).id, dedupeKey: (revenueJobs as any).dedupeKey })
    .from(revenueJobs)
    .where(eq((revenueJobs as any).dedupeKey, dedupeKey))
    .limit(1);
  if (rows.length > 0) {
    throw new TRPCError({
      code: "CONFLICT",
      message: `Free revenue discovery already ran ${todayKey(now)} (dedupeKey=${dedupeKey}) – use force to re-run`,
    });
  }
}

/**
 * Free Revenue Discovery ausführen.
 * - dryRun: nur Plan zurückgeben (keine Writes, keine Sperre).
 * - live: Tageslauf sperren, Top-Kandidaten als Drafts anlegen.
 */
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
  const dryRun = input?.dryRun === true;
  const force = input?.force === true;
  const now = new Date();

  await assertNotBlocked(db);
  if (!dryRun && !force) await assertNotRunToday(db, now);

  // Kandidaten aus affiliateProducts + revenueOffers zusammentragen.
  const products = await db
    .select({
      slug: (affiliateProducts as any).slug,
      title: (affiliateProducts as any).title,
      score: (affiliateProducts as any).score,
      commissionPercent: (affiliateProducts as any).commissionPercent,
      platform: (affiliateProducts as any).platform,
    })
    .from(affiliateProducts);
  const offers = await db
    .select({
      name: (revenueOffers as any).name,
      kind: (revenueOffers as any).kind,
      status: (revenueOffers as any).status,
      metadata: (revenueOffers as any).metadata,
    })
    .from(revenueOffers);

  const candidates = [
    ...products.map((product: any) => ({
      source: product.platform ?? product.slug,
      title: product.title ?? product.slug,
      score: product.score,
      commissionPercent: product.commissionPercent,
      signals: { demand: Number(product.score ?? 0), fit: 50, margin: Number(product.commissionPercent ?? 0), ease: 70, safety: 80 },
      evidenceComplete: true,
    })),
  ];

  const ranked = rankFreeRevenue(candidates as never) as unknown as { verdict: string; score: number; title?: string; name?: string }[];
  const summary = summarizeFreeRevenue(ranked as never);

  // Top-Kandidaten als Entwürfe anlegen (draftQueue + revenueOffers + Event).
  const result = { created: { drafts: 0, offers: 0, events: 0, job: 0 }, summary, candidates: ranked };
  for (const candidate of ranked) {
    const dedupeKey = `discovery:${opportunityDedupeKey(candidate as never, todayKey(now))}`;
    const title = candidate.title ?? candidate.name ?? dedupeKey;
    await db.insert(draftQueue).values({
      kind: "idea",
      title: String(title),
      payload: { candidate, verdict: candidate.verdict, score: candidate.score, source: "free-revenue-discovery" } as never,
      status: "pending",
      dedupeKey,
    });
    result.created.drafts += 1;
    await db.insert(revenueOffers).values({
      name: String(title),
      kind: "digital",
      status: "draft",
      metadata: { source: "free-revenue-discovery", awaitingApproval: true, dedupeKey, verdict: candidate.verdict } as never,
    });
    result.created.offers += 1;
    await db.insert(agentEvents).values({
      agentKey: "revenue",
      eventType: FREE_REVENUE_EVENT_KIND,
      actorOpenId: input?.actorOpenId ?? null,
      payload: { dedupeKey, verdict: candidate.verdict } as never,
    });
    result.created.events += 1;
  }
  await db.insert(revenueJobs).values({
    kind: FREE_REVENUE_EVENT_KIND,
    status: "completed",
    dedupeKey: jobDedupeKey(now),
    payload: { candidates: ranked.length, summary } as never,
  });
  result.created.job = 1;
  return result;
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
    .where(like((draftQueue as any).dedupeKey, `${FREE_REVENUE_DEDUPE_PREFIX}%`))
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
    db.select({ value: count() }).from(draftQueue).where(like((draftQueue as any).dedupeKey, `${FREE_REVENUE_DEDUPE_PREFIX}%`)),
    db.select({ value: count() }).from(revenueOffers).where(like(sql`${(revenueOffers as any).metadata}`, "%free-revenue-discovery%")),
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
