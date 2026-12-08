/**
 * Sprint 365 — Publishing-Router: Kampagnen einreihen, Status, Abbruch,
 * Retry und Autopilot-Uebersicht. Nutzer-gescoped via ctx.user.openId.
 */
import { z } from "zod";
import { adminProcedure, protectedProcedure, router } from "./_core/trpc";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "./db";
import { publishingJobs } from "../drizzle/schema";
import { groupPublishingFailures, summarizeUncertainBlockers } from "../lib/publishing-failure-reasons-logic";
import {publishingOpsOverviewDb} from "./publishing-ops";
import {isAutopilotEnabled} from "../lib/publishing-queue-logic";
import { listUncertainPublishingForAdmin, listPublishingReviewHistory, reconcileUncertainPublishingJob } from "./publishing-review";
import {
  cancelPublishingJob,
  getPublishingModeOverview,
  publicAssetBaseUrl,
  readPlatformCredentialsFromEnv,
  setPublishingJobAssets,
  setPublishingJobAsset,
  enqueueCampaignForUser,
  listPublishingJobsForUser,
} from "./publishing-service";
import { retryFailedJobsControlled } from "./publishing-retry-service";
import { requireHumanCreatorReviewer } from "./creator-commercial-drafts-router";
import {
  studioPublicationEnabled, studioPublishingPlan, studioPublishingAsset, studioPublishKey, studioScheduleInput, studioSelection,
} from "./studio-publishing";

export const publishingRouter = router({
  studioPlan: adminProcedure.input(studioSelection).query(({ ctx, input }) => {
    requireHumanCreatorReviewer(ctx.user);
    const enabled = studioPublicationEnabled();
    return { enabled, channels: studioPublishingPlan(input, readPlatformCredentialsFromEnv(), publicAssetBaseUrl(), enabled) };
  }),

  studioSchedule: adminProcedure.input(studioScheduleInput).mutation(async ({ ctx, input }) => {
    requireHumanCreatorReviewer(ctx.user);
    const now = Date.now();
    const scheduledFor = new Date(input.scheduledAt);
    if (scheduledFor.getTime() < now + 60_000 || scheduledFor.getTime() > now + 7 * 86_400_000) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Der Start muss zwischen einer Minute und sieben Tagen in der Zukunft liegen." });
    }
    const base = publicAssetBaseUrl();
    const plan = studioPublishingPlan(input, readPlatformCredentialsFromEnv(), base, studioPublicationEnabled());
    const selected = plan.filter(item => input.channels.includes(item.platform));
    if (selected.some(item => !item.ready)) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Mindestens ein gewählter Kanal ist für diesen Beitrag blockiert." });
    }
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Publishing-Warteschlange nicht verfügbar." });
    const assetUrl = studioPublishingAsset(base, input);
    let inserted: { id: number }[];
    try {
      inserted = await db.insert(publishingJobs).values(selected.map(item => ({
        userOpenId: ctx.user.openId,
        product: "CyberSarah Creator Studio",
        goal: "reach",
        contentOverride: item.caption,
        persona: input.persona,
        platform: item.platform,
        campaignDay: 1,
        scheduledFor,
        dedupeKey: `${studioPublishKey(input, scheduledFor)}|${item.platform}`,
        assetUrl: item.format === "text" ? null : assetUrl,
      }))).onConflictDoNothing({ target: [publishingJobs.userOpenId, publishingJobs.dedupeKey] })
        .returning({ id: publishingJobs.id });
    } catch {
      throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Publishing-Auftrag konnte nicht bestätigt werden." });
    }
    return { inserted: inserted.length, existing: selected.length - inserted.length, scheduledAt: scheduledFor.toISOString() };
  }),

  /** Read-only monitoring; no secrets and no cross-account totals. */
  opsOverview: adminProcedure.query(async ({ctx})=>{
    const db=await getDb();
    if(!db) throw new TRPCError({code:"SERVICE_UNAVAILABLE",message:"Datenbank nicht verfügbar."});
    const counts=await publishingOpsOverviewDb(db,ctx.user.openId);
    // Sprint 44 — Fehlergruende je Provider und Ursache, ausschliesslich aus
    // gespeicherten Fehlertexten des eigenen Kontos (max. 200 aktuelle Jobs).
    const recentFailed = await db.select({
      platform: publishingJobs.platform,
      status: publishingJobs.status,
      attempts: publishingJobs.attempts,
      lastError: publishingJobs.lastError,
    }).from(publishingJobs).where(and(
      eq(publishingJobs.userOpenId, ctx.user.openId),
      inArray(publishingJobs.status, ["fehlgeschlagen", "versand_ungeklaert"]),
    )).orderBy(desc(publishingJobs.updatedAt)).limit(200);
    return {
      ...counts,
      autopilotConfigured:isAutopilotEnabled(process.env.PUBLISHING_AUTOPILOT),
      modes:getPublishingModeOverview(),
      failureReasons: groupPublishingFailures(recentFailed),
      // Sprint 11.4 — "unklar" trennt jetzt Entscheidung von kaputtem Zugang.
      uncertainBlockers: summarizeUncertainBlockers(recentFailed),
    };
  }),

  /** Admin can inspect only their OWN uncertain jobs (never cross-tenant). */
  reviewQueue: adminProcedure.input(z.object({
    limit:z.number().int().min(1).max(50).optional(),
    offset:z.number().int().min(0).max(5000).optional(),
    platform:z.enum(["x","linkedin","threads","bluesky","instagram","tiktok"]).optional(),
    search:z.string().trim().max(80).optional(),
  }).optional()).query(async ({ctx,input}) => {
    const db=await getDb();
    if (!db) throw new TRPCError({code:"SERVICE_UNAVAILABLE",message:"Datenbank nicht verfügbar."});
    const [queue,events]=await Promise.all([
      listUncertainPublishingForAdmin(db,ctx.user.openId,input??{}),
      listPublishingReviewHistory(db,ctx.user.openId),
    ]);
    return {
      ...queue,
      jobs:queue.jobs.map(job=>({...job,updatedAt:job.updatedAt.toISOString(),
        scheduledFor:job.scheduledFor.toISOString()})),
      events:events.map(event=>({...event,reviewedAt:event.reviewedAt.toISOString()})),
    };
  }),
  /**
   * Explicit human review only, never resend. The two exact confirmation
   * tokens prevent accidental execution by an unconfirmed UI click.
   */
  reconcile: adminProcedure.input(z.discriminatedUnion("resolution", [
    z.object({
      jobId:z.number().int().positive(),
      resolution:z.literal("confirmed_published"),
      externalId:z.string().trim().min(4).max(300),
      evidence:z.string().trim().min(16).max(1200),
      confirmation:z.literal("VEROEFFENTLICHUNG_VERIFIZIERT"),
    }),
    z.object({
      jobId:z.number().int().positive(),
      resolution:z.literal("closed_without_replay"),
      evidence:z.string().trim().min(16).max(1200),
      confirmation:z.literal("OHNE_WIEDERHOLUNG_SCHLIESSEN"),
    }),
  ])).mutation(async ({ctx,input}) => {
    const db=await getDb();
    if (!db) throw new TRPCError({code:"SERVICE_UNAVAILABLE",message:"Datenbank nicht verfügbar."});
    const changed=await reconcileUncertainPublishingJob(db,ctx.user.openId,ctx.user.openId,input.jobId,input);
    if (!changed) throw new TRPCError({code:"CONFLICT",message:"Der Job wurde bereits bearbeitet oder gehört nicht zu Ihrem Konto."});
    return {reviewed:true};
  }),

  enqueueCampaign: protectedProcedure
    .input(
      z.object({
        product: z.string().trim().min(3).max(500),
        goal: z.enum(["aufmerksamkeit", "wachstum", "umsatz"]),
        days: z.number().int().min(1).max(30).optional(),
        assetUrl: z.string().url().max(1000).optional(),
        assetUrls: z.array(z.string().url().max(1000)).max(10).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const result = await enqueueCampaignForUser(ctx.user.openId, {
        product: input.product,
        goal: input.goal,
        days: input.days,
        assetUrl: input.assetUrl,
        assetUrls: input.assetUrls,
      });
      return {
        planned: result.planned,
        inserted: result.inserted,
        skipped: result.planned - result.inserted,
        focusPersona: result.focusPersona,
        firstSlotAt: result.firstSlotAt.toISOString(),
        autopilot: "aktiv — faellige Jobs werden im 60-Sekunden-Takt verarbeitet.",
      };
    }),

  status: protectedProcedure
    .input(z.object({ statuses: z.array(z.string()).optional(), limit: z.number().int().min(1).max(200).optional() }))
    .query(async ({ ctx, input }) => {
      const jobs = await listPublishingJobsForUser(ctx.user.openId, {
        statuses: input.statuses,
        limit: input.limit,
      });
      const modes = getPublishingModeOverview();
      return {
        jobs: jobs.map((job) => ({
          id: job.id,
          persona: job.persona,
          platform: job.platform,
          campaignDay: job.campaignDay,
          status: job.status,
          requiresManualReview: job.status === "versand_ungeklaert",
          mode: job.mode,
          visibility: job.mode === "live_private" ? "private" : job.mode === "live" ? "public" : null,
          scheduledFor: job.scheduledFor.toISOString(),
          publishedAt: job.publishedAt?.toISOString() ?? null,
          lastError: job.lastError,
          product: job.product,
        })),
        modes,
      };
    }),

  setAsset: protectedProcedure
    .input(z.object({ jobId: z.number().int().positive(), assetUrl: z.string().url().max(1000) }))
    .mutation(async ({ ctx, input }) => ({ updated: await setPublishingJobAsset(ctx.user.openId, input.jobId, input.assetUrl) })),

  setAssets: protectedProcedure
    .input(z.object({ jobId: z.number().int().positive(), assetUrls: z.array(z.string().url().max(1000)).min(2).max(10) }))
    .mutation(async ({ ctx, input }) => ({ updated: await setPublishingJobAssets(ctx.user.openId, input.jobId, input.assetUrls) })),

  cancel: protectedProcedure
    .input(z.object({ jobId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => ({ cancelled: await cancelPublishingJob(ctx.user.openId, input.jobId) })),

  retryFailed: protectedProcedure.mutation(async ({ ctx }) => {
    const result = await retryFailedJobsControlled({ userOpenId: ctx.user.openId });
    if (!result.ok) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: result.detail ?? "Retry-Prüfung fehlgeschlagen." });
    return {
      requeued: result.requeued,
      considered: result.considered,
      skipped: result.skipped,
      tokenRefresh: result.tokenRefresh,
      detail: result.detail,
    };
  }),
});
