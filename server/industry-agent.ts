import { and, eq, sql } from "drizzle-orm";
import Stripe from "stripe";
import { draftQueue, revenueOffers } from "../drizzle/schema";
import { industryDay, industryEnabled } from "../lib/industry-day";
import { channelAutopilotDraftGate, channelDraftEvidenceGate, decideChannelAutopilot, type ChannelAutopilotSnapshot } from "../lib/channel-autopilot-logic";
import { refundRiskPlan } from "../lib/growth-refund-guard";
import { validateDraftPayload } from "../lib/draft-engine-logic";
import { getDb } from "./db";

const kind = "industry_starter";
type Plan = ReturnType<typeof industryDay>;
const stripeEnabled = () => process.env.INDUSTRY_STRIPE_DRAFTS === "1" &&
  /^sk_live_/.test(process.env.STRIPE_SECRET_KEY ?? "");

export async function provisionProduct(product: Plan["product"], api: Pick<Stripe["products"], "create" | "retrieve">) {
  let existing;
  try {
    existing = await api.retrieve(product.code);
  } catch (error) {
    if (!(error instanceof Stripe.errors.StripeInvalidRequestError && error.code === "resource_missing")) throw error;
    existing = await api.create({
      id: product.code, name: product.name, description: product.description,
      active: false, url: product.url,
      metadata: { source: "cybersarah-industry", code: product.code, package: "starter" },
    }, { idempotencyKey: product.code });
  }
  if (existing.id !== product.code || existing.active || !existing.livemode ||
      existing.metadata.source !== "cybersarah-industry" || existing.metadata.code !== product.code ||
      existing.name !== product.name || existing.url !== product.url) throw Error("Product needs review");
  return existing.id;
}

export function industryGate(s: ChannelAutopilotSnapshot) {
  if (!industryEnabled(process.env)) return "Autopilot pausiert";
  if (refundRiskPlan(s)) return "Erstattungen prüfen";
  if (!channelDraftEvidenceGate(s).allowed) return "Messdaten prüfen";
  if (!channelAutopilotDraftGate(s).allowed) return "Offene Freigaben bearbeiten";
  if (decideChannelAutopilot(s).lever === "RELIABILITY") return "Kanalverbindung prüfen";
  return null;
}

export async function industryStatus(s: ChannelAutopilotSnapshot) {
  const plan = industryDay(new Date(), decideChannelAutopilot(s).lever);
  const db = await getDb();
  if (!db) throw Error("Database unavailable");
  const [offer] = await db.select({ metadata: revenueOffers.metadata }).from(revenueOffers)
    .where(and(eq(revenueOffers.kind,kind),eq(revenueOffers.targetUrl,plan.product.url))).limit(1);
  const [draft] = await db.select({ status: draftQueue.status, title: draftQueue.title }).from(draftQueue)
    .where(eq(draftQueue.dedupeKey, "industry:" + plan.date)).limit(1);
  return { plan, blocked: industryGate(s), draft: draft ?? null, local: !!offer,
    stripe: offer?.metadata.stripeProductId === plan.product.code ? "Inaktives Produkt zugeordnet" :
      stripeEnabled() ? "Zuordnung offen" : "Stripe-Erstellung deaktiviert" };
}

/** Runs in the existing channel timer. No publishing calls or payment links. */
export async function runIndustryDay(s: ChannelAutopilotSnapshot) {
  if (!industryEnabled(process.env)) return;
  const db = await getDb();
  if (!db) return;
  const plan = industryDay(new Date(), decideChannelAutopilot(s).lever);
  const { product } = plan;
  const offer = await db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('cybersarah-channel-autopilot'))`);
    const [existing] = await tx.select().from(revenueOffers)
      .where(and(eq(revenueOffers.kind,kind),eq(revenueOffers.targetUrl,product.url))).limit(1);
    // Private catalog briefs can be prepared before the first measurement.
    const item = existing ?? (await tx.insert(revenueOffers).values({
      kind, status:"draft", name:product.name, priceCents:product.priceCents,
      targetUrl:product.url, metadata:{ code:product.code, description:product.description,
        packageId:"starter", interval:"month", currency:"EUR", approvalRequired:true },
    }).returning())[0];
    if (item.status !== "draft" || item.metadata.code !== product.code || item.priceCents !== product.priceCents) return;
    if (industryGate(s)) return;
    const pending = await tx.select({kind:draftQueue.kind}).from(draftQueue).where(eq(draftQueue.status,"pending"));
    if (!channelAutopilotDraftGate({...s,
      pendingContentDrafts:pending.filter(x=>x.kind==="content").length,
      pendingRevenueDrafts:pending.filter(x=>x.kind==="revenue-loop").length,
    }).allowed) return;
    const post = validateDraftPayload("content", {
      personaId:plan.personaId, platform:plan.platform, topic:plan.topic, content:plan.content,
      disclosure:"KI-Figur und Werbung. Kanal, Profil und Link vor Freigabe prüfen.",
    });
    if (!post.valid) return;
    await tx.insert(draftQueue).values({kind:"content",status:"pending",title:post.title,
      createdBy:"industry-agent",dedupeKey:"industry:"+plan.date,payload:post.payload,
    }).onConflictDoNothing({target:draftQueue.dedupeKey});
    return item;
  });
  if (!offer || offer.metadata.stripeProductId || !stripeEnabled() || !industryEnabled(process.env)) return;
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {timeout:5000,maxNetworkRetries:1});
  const stripeProductId = await provisionProduct(product,stripe.products);
  await db.update(revenueOffers).set({
    metadata:sql`${revenueOffers.metadata} || jsonb_build_object('stripeProductId', ${stripeProductId}::text)`,
    updatedAt:new Date(),
  }).where(and(eq(revenueOffers.id,offer.id),eq(revenueOffers.status,"draft")));
}
