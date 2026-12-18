import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { revenueOffers } from "../drizzle/schema";
import { buildInactiveCreatorPack, buildProductScriptDraft, readCreatorPrepModes, type CreatorPrepModes } from "../lib/creator-prep-logic";
import { planInfluencerCampaign } from "../lib/influencer-reach-logic";
import { listAssetPacksForUser, savePreparedCreatorPack } from "./asset-packs";
import { prepareEditorialBundle, readEditorialBundles } from "./creator-editorial-service";
import { buildCreatorChannelDrafts } from "./creator-channel-draft-logic";
import { creatorCapabilitySync } from "./creator-capability-sync-store";
import { getDb, getModelRouterSetting, updateModelRouterSettingAtomic } from "./db";

const modesKey = (actor: string) => `creator-prep.modes.${actor}`;
const scriptsKey = (actor: string) => `creator-prep.scripts.${actor}`;
const channelKey = (actor: string) => `creator-prep.channels.${actor}`;
type ChannelDraft = NonNullable<Awaited<ReturnType<typeof buildCreatorChannelDrafts>>> & { key: string };
function readChannelDrafts(raw: unknown): ChannelDraft[] {
  return Array.isArray(raw) ? raw.slice(0, 20).filter(row => row && typeof row.key === "string" &&
    row.status === "DRAFT" && row.publishable === false && Array.isArray(row.assets)) : [];
}
type Draft = NonNullable<ReturnType<typeof buildProductScriptDraft>> & { key: string };
function getDrafts(raw: unknown): Draft[] {
  return Array.isArray(raw) ? raw.slice(0, 20).filter(row => row && typeof row.key === "string" &&
    row.status === "DRAFT" && row.publishable === false && Array.isArray(row.scenes)) : [];
}
async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Creator-Autopilot nicht verfügbar." });
  return db;
}
export async function creatorPrepOverview(actor: string) {
  await requireDb();
  const [modes, scripts, packs, channels, editorial] = await Promise.all([
    getModelRouterSetting<unknown>(modesKey(actor)), getModelRouterSetting<unknown>(scriptsKey(actor)), listAssetPacksForUser(actor), getModelRouterSetting<unknown>(channelKey(actor)), readEditorialBundles(actor),
  ]);
  return { modes: readCreatorPrepModes(modes), latestScript: getDrafts(scripts)[0] ?? null, latestChannelDrafts: readChannelDrafts(channels)[0] ?? null, latestEditorialBundle: editorial[0] ?? null,
    preparedPacks: packs.filter(pack => /^auto_studio_v1_[a-z]+$/.test(pack.id)).map(pack => ({ id: pack.id, name: pack.name, active: pack.active })) };
}
export function setCreatorPrepMode(actor: string, area: keyof CreatorPrepModes, enabled: boolean) {
  return updateModelRouterSettingAtomic<CreatorPrepModes>(modesKey(actor), old => ({ ...readCreatorPrepModes(old), [area]: enabled }));
}
type Offer = { id: number; kind: string; name: string; status: string };
export async function prepareCreatorOffer(actor: string, offer: Offer, manual?: keyof CreatorPrepModes): Promise<{
  asset: "created" | "existing" | "full" | "skipped"; script: "created" | "existing" | "skipped"; channels: "created" | "existing" | "blocked" | "skipped"; editorial: "created" | "existing" | "blocked" | "skipped";
}> {
  if (offer.status !== "draft" || offer.name.trim().length < 3) return { asset: "skipped" as const, script: "skipped" as const, channels: "skipped" as const, editorial: "skipped" as const };
  const modes = manual ? { assets: manual === "assets", scripts: manual === "scripts", channelDrafts: manual === "channelDrafts", editorial: manual === "editorial" }
    : readCreatorPrepModes(await getModelRouterSetting<unknown>(modesKey(actor)));
  if (!modes.assets && !modes.scripts && !modes.channelDrafts && !modes.editorial) return { asset: "skipped" as const, script: "skipped" as const, channels: "skipped" as const, editorial: "skipped" as const };
  const persona = planInfluencerCampaign(offer.name, "umsatz", { days: 1 }).focusPersona;
  const pack = modes.assets ? buildInactiveCreatorPack(persona) : null;
  const asset = pack ? await savePreparedCreatorPack(actor, pack) : "skipped" as const;
  const draft = modes.scripts ? buildProductScriptDraft(offer, persona) : null;
  let script: "created" | "existing" | "skipped" = "skipped";
  if (draft) {
    const key = createHash("sha256").update(JSON.stringify([1, offer.id, offer.kind, draft.title, persona])).digest("hex");
    await updateModelRouterSettingAtomic<Draft[]>(scriptsKey(actor), (old) => {
      const current = getDrafts(old);
      if (current.some(row => row.key === key)) { script = "existing"; return current; }
      script = "created";
      return [{ ...draft, key }, ...current].slice(0,20);
    });
  }
  let channels: "created" | "existing" | "blocked" | "skipped" = "skipped";
  if (modes.channelDrafts) {
    try {
      const { active, generation } = await creatorCapabilitySync.read();
      const plan = await buildCreatorChannelDrafts(active, { offerId: offer.id, title: offer.name, personaId: persona });
      if (!plan) channels = "blocked";
      else {
        const key = createHash("sha256").update(JSON.stringify([1, generation, offer.kind, plan.offerId, plan.title, persona])).digest("hex");
        await updateModelRouterSettingAtomic<ChannelDraft[]>(channelKey(actor), old => {
          const history = readChannelDrafts(old);
          if (history.some(row => row.key === key)) { channels = "existing"; return history; }
          channels = "created";
          return [{ ...plan, key }, ...history].slice(0,20);
        });
      }
    } catch { channels = "blocked"; }
  }
  const editorial = modes.editorial ? await prepareEditorialBundle(actor, offer) : "skipped" as const;
  return { asset, script, channels, editorial };
}

export async function prepareLatestCreatorOffer(actor: string, area: keyof CreatorPrepModes) {
  const db = await requireDb();
  const [offer] = await db.select({ id: revenueOffers.id, kind: revenueOffers.kind, name: revenueOffers.name, status: revenueOffers.status })
    .from(revenueOffers).where(and(eq(revenueOffers.status,"draft"))).orderBy(desc(revenueOffers.updatedAt), desc(revenueOffers.id)).limit(1);
  return offer ? prepareCreatorOffer(actor, offer, area) : null;
}
