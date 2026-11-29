/**
 * CyberSarah OS v5 — AI Influencer Factory, Persistenz (Etappe 2).
 * Publishing NIEMALS direkt: Jeder Auftrag -> approvals(kind=publishing,
 * status=pending) + draftQueue(kind=content, status=pending), plus
 * agent_events. Keine publishingJobs, kein approved, keine externen
 * Calls/Secrets. Ohne DB -> PRECONDITION_FAILED (Fail-Closed).
 */
import { TRPCError } from "@trpc/server";
import { and, count, desc, eq } from "drizzle-orm";
import { createHash } from "node:crypto";

import { agentEvents, approvals, draftQueue, influencers } from "../drizzle/schema";
import {
  FACTORY_INFLUENCERS,
  buildFactoryHealth,
  buildPublishingRequest,
  getFactoryInfluencer,
  publishingRoute,
  type FactoryInfluencerKey,
  type PublishingChannelKey,
} from "../lib/influencer-factory-logic";
import { getDb } from "./db";

function requireDb() {
  return getDb().then((db) => {
    if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Datenbank ist nicht konfiguriert. Influencer-Factory nicht verfuegbar." });
    return db;
  });
}

type Db = Awaited<ReturnType<typeof requireDb>>;

/** Legt die 3 Factory-Influencer idempotent an (unique name, onConflictDoNothing). */
export async function ensureFactoryInfluencers(db: Db) {
  const rows = FACTORY_INFLUENCERS.map((inf) => ({
    name: inf.name,
    platform: inf.platforms[0] ?? "",
    status: "active",
    health: "healthy",
    metadata: { key: inf.key, niche: inf.niche, tonality: inf.tonality, platforms: [...inf.platforms], contentPillars: [...inf.contentPillars], disclosure: inf.disclosure },
  }));
  await db.insert(influencers).values(rows).onConflictDoNothing({ target: influencers.name });
  return db.select().from(influencers);
}

/** Influencer + Factory-Health (Counts aus approvals/draftQueue, beide pending). */
export async function listFactory() {
  const db = await requireDb();
  const rows = await ensureFactoryInfluencers(db);
  const [[pendingApprovals], [pendingDrafts]] = await Promise.all([
    db.select({ value: count() }).from(approvals).where(and(eq(approvals.kind, "publishing"), eq(approvals.status, "pending"))),
    db.select({ value: count() }).from(draftQueue).where(eq(draftQueue.status, "pending")),
  ]);
  const pendingApprovalsCount = Number(pendingApprovals?.value ?? 0);
  const pendingDraftsCount = Number(pendingDrafts?.value ?? 0);
  const enriched = rows.map((row) => ({
    ...row,
    healthInfo: buildFactoryHealth({ influencerStatus: row.status, pendingApprovals: pendingApprovalsCount, pendingDrafts: pendingDraftsCount, failedJobs: 0 }),
  }));
  return { influencers: enriched, pendingApprovals: pendingApprovalsCount, pendingDrafts: pendingDraftsCount, generatedAt: new Date().toISOString() };
}

export type RequestPublishingInput = {
  influencerKey: FactoryInfluencerKey;
  channel: PublishingChannelKey;
  topic: string;
  platform?: string;
  scheduledFor?: string;
};

/**
 * Validiert den Auftrag, legt approvals(pending) + draftQueue(pending,
 * kind=content) an und schreibt agent_events(publishing_requested).
 * dedupeKey: publishing:<key>:<channel>:<hash(topic)>. Publish erfolgt
 * erst nach menschlicher Freigabe — hier niemals.
 */
export async function requestPublishing(input: RequestPublishingInput, actorOpenId?: string) {
  const result = buildPublishingRequest(input);
  if (!result.ok) throw new TRPCError({ code: "BAD_REQUEST", message: result.error });
  const request = result.request;
  const influencer = getFactoryInfluencer(request.influencerKey)!;
  const route = publishingRoute(request);
  const db = await requireDb();
  const hash = createHash("sha256").update(request.topic).digest("hex").slice(0, 16);
  const dedupeKey = `publishing:${request.influencerKey}:${request.channel}:${hash}`.slice(0, 220);
  const payload = {
    influencerKey: request.influencerKey,
    influencerName: influencer.name,
    channel: request.channel,
    topic: request.topic,
    platform: request.platform,
    scheduledFor: request.scheduledFor,
    requiresHumanApproval: route.requiresHumanApproval,
    nextStep: route.nextStep,
  };
  const [approval] = await db
    .insert(approvals)
    .values({ kind: route.approvalKind, status: "pending", requestedBy: actorOpenId ?? "admin", payload })
    .returning();
  const [draft] = await db
    .insert(draftQueue)
    .values({ kind: route.draftKind, title: `${influencer.name} · ${request.topic.slice(0, 120)}`, payload: { ...payload, approvalId: approval?.id ?? null }, status: "pending", createdBy: actorOpenId ?? "admin", dedupeKey })
    .onConflictDoNothing({ target: draftQueue.dedupeKey })
    .returning();
  await db.insert(agentEvents).values({
    agentKey: "content",
    missionId: null,
    eventType: "publishing_requested",
    confidence: "1",
    actorOpenId: actorOpenId ?? null,
    payload: { ...payload, approvalId: approval?.id ?? null, draftId: draft?.id ?? null, dedupeKey },
  });
  return { approvalId: approval?.id ?? null, draftId: draft?.id ?? null, requiresHumanApproval: true as const, status: "pending_human_approval" as const };
}

/** Alle Publishing-Approvals, neuste zuerst. */
export async function listPublishingRequests(limit = 50) {
  const db = await requireDb();
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  return db.select().from(approvals).where(eq(approvals.kind, "publishing")).orderBy(desc(approvals.createdAt), desc(approvals.id)).limit(safeLimit);
}
