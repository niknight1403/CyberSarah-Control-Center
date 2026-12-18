import { and, eq, gte, sql } from "drizzle-orm";
import { getFunnelSummary } from "./analytics-service";
import { fetchRevenueOsSnapshot } from "./revenue-os";
import {
  crossSellOverview,
  expansionOverview,
  haraOverview,
  saasOverview,
} from "./revenue-command-service";
import { getDb } from "./db";
import { chooseAreaDrafts, readAreaModes, REVENUE_AUTOPILOT_MODE_KEY } from "../lib/revenue-autopilot-area-logic";
import { canAutoApproveInternalRevenueDraft, internalRevenueReviewEnabled, INTERNAL_REVENUE_REVIEWER } from "../lib/revenue-internal-review-logic";
import { agentEvents, draftQueue, modelRouterSettings } from "../drizzle/schema";
import {
  buildRevenueOpportunities,
  revenueAutopilotStatus,
  type RevenueAutopilotSnapshot,
  type RevenueOpportunity,
} from "../lib/revenue-autopilot-logic";
import { DRAFT_MAX_PENDING_BY_KIND, type RevenueLoopDraftPayload } from "../lib/draft-engine-logic";

async function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

export async function collectRevenueAutopilotSnapshot(): Promise<RevenueAutopilotSnapshot> {
  const [funnel, saas, revenueOs, crossSell, expansion, hara] = await Promise.all([
    safe(() => getFunnelSummary()),
    safe(() => saasOverview()),
    safe(() => fetchRevenueOsSnapshot()),
    safe(() => crossSellOverview()),
    safe(() => expansionOverview()),
    safe(() => haraOverview()),
  ]);

  const summary = funnel?.summary;
  const affiliateOk = revenueOs?.status === "ok" ? revenueOs : null;
  const crossRules = crossSell?.rules ?? [];
  const recommended = crossRules.reduce((sum, rule) => sum + Number(rule.anzahl_empfohlen ?? 0), 0);
  const converted = crossRules.reduce((sum, rule) => sum + Number(rule.anzahl_konvertiert ?? 0), 0);

  return {
    landingViews: summary?.landingViews ?? null,
    signups: summary?.signups ?? null,
    checkoutStarts: summary?.checkoutStarts ?? null,
    upgrades: summary?.upgrades ?? null,
    stripeCheckoutStarted: saas?.checkout?.started ?? null,
    stripeCheckoutCompleted: saas?.checkout?.completed ?? null,
    stripeCheckoutSuccessRate: saas?.checkout?.successRate ?? null,
    invoiceSuccessRate: saas?.subscriptions?.invoiceSuccessRate ?? null,
    invoiceAttempts: saas?.subscriptions?.invoiceAttempts ?? null,
    mrrEur: saas?.subscriptions?.mrrEur ?? null,
    newMrr1dEur: saas?.subscriptions?.newMrr1dEur ?? null,
    newMrr7dEur: saas?.subscriptions?.newMrr7dEur ?? null,
    activeSubscriptions: saas?.subscriptions?.active ?? null,
    affiliateClicks: affiliateOk?.affiliateClicks ?? null,
    affiliateConversions: affiliateOk?.affiliateConversions ?? null,
    crossSellRecommended: crossSell ? recommended : null,
    crossSellConverted: crossSell ? converted : null,
    validatedExpansionOpportunities: expansion
      ? expansion.opportunities.filter((item) => item.validiert).length
      : null,
    haraOpenProposals: hara?.counts.open ?? null,
  };
}

export async function revenueAutopilotOverview() {
  const snapshot = await collectRevenueAutopilotSnapshot();
  const opportunities = buildRevenueOpportunities(snapshot);
  return {
    status: revenueAutopilotStatus(opportunities),
    snapshot,
    opportunities,
    internalReviewerEnabled: internalRevenueReviewEnabled(process.env.REVENUE_INTERNAL_APPROVER_ENABLED),
    generatedAt: new Date().toISOString(),
  };
}

export const REVENUE_AUTOPILOT_MAX_PENDING = 3;

export async function persistAutopilotDraftsAtomic(
  opportunities: RevenueOpportunity[],
  maxDrafts: number,
): Promise<{ generated: number; internallyApproved: number; skipped: string[] }> {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Revenue-Autopilot kann keine Entwuerfe speichern.");

  return db.transaction(async (tx) => {
    // Ein Lauf zur Zeit — verhindert Doppelentwuerfe bei Cron/Admin-Rennen.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('cybersarah-revenue-autopilot'))`);

    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${REVENUE_AUTOPILOT_MODE_KEY}))`);
    const [storedModes] = await tx.select({ value: modelRouterSettings.value }).from(modelRouterSettings)
      .where(eq(modelRouterSettings.key, REVENUE_AUTOPILOT_MODE_KEY)).limit(1);
    const modes = readAreaModes(storedModes?.value);
    const pendingRows = await tx
      .select({ payload: draftQueue.payload })
      .from(draftQueue)
      .where(and(eq(draftQueue.kind, "revenue-loop"), eq(draftQueue.status, "pending")));

    const pendingKeys = new Set<string>();
    for (const row of pendingRows) {
      const payload = row.payload as RevenueLoopDraftPayload;
      if (payload.autopilotKey) pendingKeys.add(payload.autopilotKey);
    }

    const reviewerEnabled = internalRevenueReviewEnabled(process.env.REVENUE_INTERNAL_APPROVER_ENABLED);
    const now = new Date();
    const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const existingApproved = reviewerEnabled ? await tx.select({ payload: draftQueue.payload }).from(draftQueue)
      .where(and(eq(draftQueue.kind, "revenue-loop"), eq(draftQueue.status, "approved"),
        eq(draftQueue.decidedBy, INTERNAL_REVENUE_REVIEWER), gte(draftQueue.decidedAt, since))) : [];
    const recentKeys = new Set(pendingKeys);
    const reviewedHubs = new Set<string>();
    for (const row of existingApproved) {
      const payload = row.payload as RevenueLoopDraftPayload;
      if (payload?.autopilotKey) recentKeys.add(payload.autopilotKey);
      if (payload?.hub) reviewedHubs.add(payload.hub);
    }

    const totalPendingRevenue = pendingRows.length;
    const autopilotSlots = Math.max(0, REVENUE_AUTOPILOT_MAX_PENDING - pendingKeys.size);
    const revenueQueueSlots = Math.max(0, DRAFT_MAX_PENDING_BY_KIND["revenue-loop"] - totalPendingRevenue);
    const availableSlots = Math.min(autopilotSlots, revenueQueueSlots);
    let generated = 0;
    let internallyApproved = 0;
    const skipped: string[] = [];

    const eligible = chooseAreaDrafts(opportunities, modes, recentKeys);
    for (const opportunity of eligible) {
      if (generated >= Math.min(availableSlots, Math.max(1, Math.min(5, maxDrafts)))) break;

      const payload: RevenueLoopDraftPayload = {
        hub: opportunity.hub,
        name: `AUTO · ${opportunity.title}`,
        hypothesis: opportunity.rationale,
        stages: opportunity.stages,
        metric: opportunity.metric,
        autopilotKey: opportunity.key,
        baseline: opportunity.baseline,
        target: opportunity.target,
        score: opportunity.score,
        experiment: opportunity.experiment,
        unit: opportunity.unit,
        targetValue: opportunity.targetValue,
        currentValue: opportunity.currentValue,
      };
      const approved = !reviewedHubs.has(opportunity.hub) &&
        canAutoApproveInternalRevenueDraft(opportunity, modes, reviewerEnabled);
      const [draft] = await tx.insert(draftQueue).values({
        kind: "revenue-loop",
        title: payload.name,
        payload,
        status: approved ? "approved" : "pending",
        createdBy: "revenue-autopilot",
        decidedAt: approved ? now : null,
        decidedBy: approved ? INTERNAL_REVENUE_REVIEWER : null,
      }).returning({ id: draftQueue.id });
      if (approved) {
        if (!draft) throw new Error("Interne Freigabe ohne Entwurfsnachweis.");
        await tx.insert(agentEvents).values({ agentKey: "revenue", eventType: "internal_draft_approved",
          actorOpenId: INTERNAL_REVENUE_REVIEWER,
          payload: { draftId: draft.id, key: opportunity.key, hub: opportunity.hub, evidence: opportunity.evidence,
            policy: "INTERNAL_EXPERIMENT_ONLY", externalAction: false } });
        reviewedHubs.add(opportunity.hub);
        internallyApproved += 1;
      }
      pendingKeys.add(opportunity.key);
      generated += 1;
    }

    if (availableSlots === 0 && eligible.length > 0) {
      skipped.push("Revenue-Queue voll: zuerst bestehende Experimente pruefen.");
    }
    return { generated, internallyApproved, skipped };
  });
}

export type RevenueAutopilotRunResult = {
  status: ReturnType<typeof revenueAutopilotStatus>;
  generated: number;
  internallyApproved?: number;
  skipped: string[];
  opportunities: RevenueOpportunity[];
};

export async function runRevenueAutopilot(maxDrafts = 3): Promise<RevenueAutopilotRunResult> {
  const snapshot = await collectRevenueAutopilotSnapshot();
  const opportunities = buildRevenueOpportunities(snapshot);
  const status = revenueAutopilotStatus(opportunities);
  const persisted = await persistAutopilotDraftsAtomic(opportunities, maxDrafts);
  return { status, generated: persisted.generated, internallyApproved: persisted.internallyApproved, skipped: persisted.skipped, opportunities };
}
