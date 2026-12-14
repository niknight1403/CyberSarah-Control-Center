/**
 * CyberSarah OS v5 — AI Influencer Factory, tRPC-Endpunkte (Etappe 2).
 * Alle Endpunkte sind admin-geschuetzt. Publishing geht ausschliesslich
 * ueber requestPublishing (approvals pending + draftQueue pending);
 * ein direkter Publish-Pfad existiert nicht.
 */
import { z } from "zod";

import { adminProcedure, router } from "./_core/trpc";
import { listFactory, listPublishingRequests, requestPublishing } from "./influencer-factory-service";
import { FACTORY_INFLUENCER_KEYS, PUBLISHING_CHANNEL_KEYS } from "../lib/influencer-factory-logic";

const influencerKeySchema = z.enum(FACTORY_INFLUENCER_KEYS);
const channelSchema = z.enum(PUBLISHING_CHANNEL_KEYS);

export const influencerFactoryRouter = router({
  /** Factory-Uebersicht: 3 Influencer + Health + Pending-Counts. */
  factory: adminProcedure.query(listFactory),

  /** Die 3 Factory-Influencer mit Health-Info. */
  influencers: adminProcedure.query(async () => (await listFactory()).influencers),

  /**
   * Publishing-Auftrag anlegen (Video / SEO Blog / Social Poster).
   * Legt approvals(kind=publishing, pending) + draftQueue(pending) an;
   * die Veroeffentlichung erfordert danach eine menschliche Freigabe.
   */
  requestPublishing: adminProcedure
    .input(
      z.object({
        influencerKey: influencerKeySchema,
        channel: channelSchema,
        topic: z.string().trim().min(3).max(500),
        platform: z.string().trim().min(1).max(40).optional(),
        scheduledFor: z.string().trim().min(1).max(64).optional(),
      }),
    )
    .mutation(({ ctx, input }) => requestPublishing(input, ctx.user?.openId)),

  /** Ausstehende Publishing-Anfragen (approvals, kind=publishing), neuste zuerst. */
  publishingQueue: adminProcedure
    .input(z.object({ limit: z.number().int().min(1).max(200).default(50) }))
    .query(({ input }) => listPublishingRequests(input.limit)),
});
