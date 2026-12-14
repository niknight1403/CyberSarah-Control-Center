import { growthEvidenceFreshness } from "./growth-evidence-freshness";

export const CREATOR_FEEDBACK_VERSION = 1;
export const CREATOR_FEEDBACK_MIN_IMPRESSIONS = 100;
export const CREATOR_FEEDBACK_PLATFORMS = ["instagram", "tiktok", "linkedin", "x", "threads", "bluesky", "youtube"] as const;

export type CreatorPublishingEvidence = {
  id: number;
  persona: string;
  platform: string;
  product: string;
  mode: string | null;
  status: string;
  externalId: string | null;
  insightsFetchedAt: Date | null;
  publishedAt: Date | null;
  insights: Record<string, unknown> | null;
};

const platforms = new Set<string>(CREATOR_FEEDBACK_PLATFORMS);

function readCount(metrics: Record<string, unknown>, names: readonly string[]): number | null {
  for (const name of names) {
    const value = metrics[name];
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
  }
  return null;
}

function readShares(metrics: Record<string, unknown>) {
  return readCount(metrics, ["shares", "share_count"]);
}

function percentage(part: number | null, whole: number | null) {
  return part === null || whole === null || whole <= 0 || part > whole
    ? null
    : Number((part * 100 / whole).toFixed(2));
}

type CreativeGroup = {
  personaId: string;
  platform: string;
  impressions: number;
  reachKnown: boolean;
  interactions: { numerator: number; denominator: number };
  clicks: { numerator: number; denominator: number };
  saves: { numerator: number; denominator: number };
  shares: { numerator: number; denominator: number };
  retention: { watchSeconds: number; runtimeSeconds: number; views: number };
  measuredPosts: number;
  latestInsightAt: Date;
  products: string[];
};

function addMeasurement(metric: {numerator: number; denominator: number}, value: number | null, impressions: number | null) {
  if (value === null || impressions === null || value > impressions) return;
  if (!Number.isSafeInteger(metric.numerator + value) || !Number.isSafeInteger(metric.denominator + impressions)) return;
  metric.numerator += value;
  metric.denominator += impressions;
}

function watchTime(metrics: Record<string, unknown>) {
  const views = readCount(metrics, ["views", "video_views", "plays"]);
  const average = metrics["average_watch_seconds"];
  const duration = metrics["video_duration_seconds"];
  if (!views || typeof average !== "number" || typeof duration !== "number" ||
    !Number.isFinite(average) || !Number.isFinite(duration) || average < 0 ||
    duration <= 0 || duration > 7_200 || average > duration) return null;
  return { views, average, duration };
}

function isCurrentDate(value: Date | null, since: Date, now: Date): value is Date {
  return Boolean(value && Number.isFinite(value.getTime()) && value >= since && value <= now);
}

export function buildCreatorGrowthFeedback(
  jobs: readonly CreatorPublishingEvidence[],
  now: Date,
  since: Date,
  unclassifiedAttributionCount: number,
  truncated: boolean,
) {
  const count = { paperJobs: 0, unverifiedLivePosts: 0, unsupportedRows: 0 };
  const deduped = new Map<string, CreatorPublishingEvidence>();
  for (const job of jobs) {
    if (job.mode === "sandbox" || job.mode === "paper" || job.mode === "simulated") { count.paperJobs++; continue; }
    if (job.mode !== "live" || job.status !== "veroeffentlicht" || !platforms.has(job.platform) || !job.persona.trim()) {
      count.unsupportedRows++;
      continue;
    }
    const externalId = job.externalId?.trim();
    if (!isCurrentDate(job.insightsFetchedAt, since, now) || !isCurrentDate(job.publishedAt, since, now)
      || job.insightsFetchedAt.getTime() < job.publishedAt.getTime()
      || !externalId || /^sandbox[-_:]/i.test(externalId) || !job.insights) {
      count.unverifiedLivePosts++;
      continue;
    }
    const key = JSON.stringify([job.platform, externalId]);
    const previous = deduped.get(key);
    const previousTime = previous?.insightsFetchedAt?.getTime() ?? -Infinity;
    if (!previous || job.insightsFetchedAt.getTime() > previousTime ||
      (job.insightsFetchedAt.getTime() === previousTime && job.id > previous.id)) deduped.set(key, job);
  }

  const groups = new Map<string, CreativeGroup>();
  for (const job of [...deduped.values()].sort((a, b) => a.id - b.id)) {
    const insights = job.insights!;
    const seenAt = job.insightsFetchedAt!;
    const impressions = readCount(insights, ["impressions", "reach"]);
    const interactions = readCount(insights, ["total_interactions", "engagement"]);
    const clicks = readCount(insights, ["link_clicks", "outbound_clicks"]);
    const saves = readCount(insights, ["saved", "saves"]);
    const shares = readShares(insights);
    const watch = watchTime(insights);
    if ([impressions, interactions, clicks, saves, shares, watch].every(value => value === null)) {
      count.unverifiedLivePosts++;
      continue;
    }
    const key = JSON.stringify([job.persona, job.platform]);
    const group = groups.get(key) ?? {
      personaId: job.persona, platform: job.platform, impressions: 0, reachKnown: false,
      interactions: {numerator: 0, denominator: 0}, clicks: {numerator: 0, denominator: 0},
      saves: {numerator: 0, denominator: 0}, shares: {numerator: 0, denominator: 0},
      retention: {watchSeconds: 0, runtimeSeconds: 0, views: 0},
      measuredPosts: 0, latestInsightAt: seenAt, products: [],
    };
    if (impressions !== null && Number.isSafeInteger(group.impressions + impressions)) {
      group.impressions += impressions;
      group.reachKnown = true;
    }
    addMeasurement(group.interactions, interactions, impressions);
    addMeasurement(group.clicks, clicks, impressions);
    addMeasurement(group.saves, saves, impressions);
    addMeasurement(group.shares, shares, impressions);
    if (watch && Number.isSafeInteger(group.retention.views + watch.views)) {
      group.retention.views += watch.views;
      group.retention.watchSeconds += watch.average * watch.views;
      group.retention.runtimeSeconds += watch.duration * watch.views;
    }
    group.measuredPosts++;
    if (seenAt > group.latestInsightAt) group.latestInsightAt = seenAt;
    group.products.push(job.product);
    groups.set(key, group);
  }

  const channels = [...groups.values()].sort((a, b) =>
    a.personaId.localeCompare(b.personaId) || a.platform.localeCompare(b.platform)
  ).map(group => {
    const latestInsightAt = group.latestInsightAt.toISOString();
    const fresh = growthEvidenceFreshness(latestInsightAt, now).fresh;
    const ctaRatePct = percentage(group.clicks.numerator, group.clicks.denominator);
    const affinityRatePct = percentage(group.interactions.numerator, group.interactions.denominator);
    const saveRatePct = percentage(group.saves.numerator, group.saves.denominator);
    const shareRatePct = percentage(group.shares.numerator, group.shares.denominator);
    const retentionRatePct = percentage(group.retention.watchSeconds, group.retention.runtimeSeconds);
    const ready = !truncated && fresh && group.impressions >= CREATOR_FEEDBACK_MIN_IMPRESSIONS;
    const action: "MEASURE" | "TEST_HOOK" | "TEST_CTA" = !ready ? "MEASURE"
      : (retentionRatePct !== null && group.retention.views >= CREATOR_FEEDBACK_MIN_IMPRESSIONS && retentionRatePct < 45)
        || (affinityRatePct !== null && group.interactions.denominator >= CREATOR_FEEDBACK_MIN_IMPRESSIONS && affinityRatePct < 2)
      ? "TEST_HOOK" : ctaRatePct !== null && group.clicks.denominator >= CREATOR_FEEDBACK_MIN_IMPRESSIONS && ctaRatePct < 1
        ? "TEST_CTA" : "MEASURE";
    return {
      personaId: group.personaId, platform: group.platform, latestInsightAt, fresh, ready, measuredPosts: group.measuredPosts,
      impressions: group.reachKnown ? group.impressions : null,
      measuredLinkClicks: group.clicks.denominator ? group.clicks.numerator : null,
      ctaRatePct, affinityRatePct, saveRatePct, shareRatePct, retentionRatePct, action,
      experiment: action === "TEST_HOOK" ? { change: "hook", keepConstant: ["CTA", "offer", "format"] }
        : action === "TEST_CTA" ? { change: "cta", keepConstant: ["hook", "offer", "format"] } : null,
      products: group.products,
    };
  });

  return {
    version: CREATOR_FEEDBACK_VERSION,
    live: { mode: "LIVE" as const, channels, confirmedRevenueCents: null, confirmedConversions: null },
    paper: { mode: "PAPER" as const, jobs: count.paperJobs, countedInLive: false as const },
    unclassified: { attributionRows: unclassifiedAttributionCount, ...count, truncated },
    externalActionsExecuted: 0 as const,
    gaps: { conversion: "NO_VERIFIED_MODE_AND_CURRENCY_ON_LEGACY_ATTRIBUTION" as const, retention: channels.some(channel => channel.retentionRatePct !== null) ? null : "NO_COMPARABLE_WATCH_TIME" as const },
  };
}

export function buildPaperFunnelPreview(input: {
  impressions: number; clicks: number; leads: number; purchases: number; averageOrderCents: number;
}) {
  const values = [input.impressions, input.clicks, input.leads, input.purchases, input.averageOrderCents];
  if (values.some(value => !Number.isSafeInteger(value) || value < 0)
    || input.clicks > input.impressions || input.leads > input.clicks || input.purchases > input.leads
    || !Number.isSafeInteger(input.purchases * input.averageOrderCents)) {
    throw new RangeError("INVALID_PAPER_COHORT");
  }
  return {
    mode: "PAPER" as const, countedInLive: false as const, externalActionsExecuted: 0 as const,
    rates: { ctaPct: percentage(input.clicks, input.impressions), leadPct: percentage(input.leads, input.clicks), purchasePct: percentage(input.purchases, input.leads) },
    simulatedRevenueCents: input.purchases * input.averageOrderCents,
  };
}
