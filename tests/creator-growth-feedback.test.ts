import { describe, expect, it } from "vitest";
import { buildCreatorGrowthFeedback, buildPaperFunnelPreview, type CreatorPublishingEvidence } from "../lib/creator-growth-feedback";

const now = new Date("2026-12-08T12:00:00Z");
const since = new Date("2026-11-08T12:00:00Z");
const sample = (overrides: Partial<CreatorPublishingEvidence> = {}): CreatorPublishingEvidence => ({
  id: 1, persona: "mira", platform: "instagram", product: "Creator pack", mode: "live", status: "veroeffentlicht",
  externalId: "provider-123", publishedAt: new Date("2026-12-07T10:00:00Z"),
  insightsFetchedAt: new Date("2026-12-07T12:00:00Z"), insights: { impressions: 120, total_interactions: 1 },
  ...overrides,
});

describe("creator growth feedback", () => {
  it("uses only verified publishing measurements, deduplicates provider IDs, and leaves unverified monetary attribution unknown", () => {
    const duplicateOlder = sample({ id: 2, insightsFetchedAt: new Date("2026-12-07T11:00:00Z"), insights: { impressions: 999 } });
    const data = [
      sample(), duplicateOlder,
      sample({ id: 3, mode: "sandbox", insights: { impressions: 100_000 } }),
      sample({ id: 4, externalId: "sandbox-1234", insights: { impressions: 100_000 } }),
      sample({ id: 5, insightsFetchedAt: null, externalId: "no-verified-fetch" }),
      sample({ id: 6, status: "geplant", externalId: "not-published-yet" }),
    ];
    const result = buildCreatorGrowthFeedback(data, now, since, 386, false);
    expect(result.live).toMatchObject({ mode: "LIVE", confirmedRevenueCents: null, confirmedConversions: null });
    expect(result.live.channels).toEqual([expect.objectContaining({ impressions: 120, measuredPosts: 1, action: "TEST_HOOK" })]);
    expect(result.paper).toEqual({ mode: "PAPER", jobs: 1, countedInLive: false });
    expect(result.unclassified).toMatchObject({ attributionRows: 386, unverifiedLivePosts: 2, unsupportedRows: 1 });
    expect(buildCreatorGrowthFeedback([...data].reverse(), now, since, 386, false)).toEqual(result);
  });

  it("uses only paired numerator and denominator cohorts and never turns absent observations into zero", () => {
    const data = [
      sample({ insights: { impressions: 150, link_clicks: 1 } }),
      sample({ id: 2, externalId: "another", insights: { impressions: 2000, total_interactions: -1, saves: "oops" } }),
    ];
    const [item] = buildCreatorGrowthFeedback(data, now, since, 0, false).live.channels;
    expect(item).toMatchObject({ impressions: 2150, ctaRatePct: 0.67, affinityRatePct: null, saveRatePct: null, action: "TEST_CTA" });
    expect(item.experiment).toEqual({ change: "cta", keepConstant: ["hook", "offer", "format"] });
  });

  it("does not recommend experiments for samples that are stale, small, or truncated", () => {
    const old = sample({ publishedAt: new Date("2026-12-01T10:00:00Z"), insightsFetchedAt: new Date("2026-12-01T12:00:00Z") });
    expect(buildCreatorGrowthFeedback([old], now, since, 0, false).live.channels[0]).toMatchObject({ fresh: false, action: "MEASURE" });
    expect(buildCreatorGrowthFeedback([sample({ insights: { impressions: 19, total_interactions: 0 } })], now, since, 0, false).live.channels[0]).toMatchObject({ ready: false, action: "MEASURE" });
    expect(buildCreatorGrowthFeedback([sample()], now, since, 0, true).live.channels[0]).toMatchObject({ ready: false, experiment: null });
  });

  it("uses only compatible watch-time units and weights retention by total measurable playback time", () => {
    const data = [
      sample({ insights: { impressions: 120, views: 100, average_watch_seconds: 10, video_duration_seconds: 40 } }),
      sample({ id: 2, externalId: "another", insights: { impressions: 120, views: 50, average_watch_seconds: 20, video_duration_seconds: 40 } }),
      sample({ id: 3, externalId: "bad-units", insights: { impressions: 120, views: 1000, average_watch_seconds: 2000, video_duration_seconds: 40 } }),
    ];
    const result = buildCreatorGrowthFeedback(data, now, since, 0, false);
    expect(result.gaps.retention).toBeNull();
    expect(result.live.channels[0]).toMatchObject({ retentionRatePct: 33.33, action: "TEST_HOOK" });
  });

  it("does not use future and pre-publication measurements", () => {
    const future = sample({ insightsFetchedAt: new Date("2026-12-09T12:00:00Z") });
    const prepublication = sample({ insightsFetchedAt: new Date("2026-12-06T12:00:00Z") });
    expect(buildCreatorGrowthFeedback([future, prepublication], now, since, 0, false).live.channels).toEqual([]);
  });

  it("computes explicit PAPER funnel rates and never writes or counts them in LIVE", () => {
    const cohorts = { impressions: 1000, clicks: 50, leads: 10, purchases: 2, averageOrderCents: 2499 };
    expect(buildPaperFunnelPreview(cohorts)).toEqual({
      mode: "PAPER", countedInLive: false, externalActionsExecuted: 0,
      rates: { ctaPct: 5, leadPct: 20, purchasePct: 20 }, simulatedRevenueCents: 4998,
    });
    expect(() => buildPaperFunnelPreview({ ...cohorts, purchases: 11 })).toThrow("INVALID_PAPER_COHORT");
    expect(() => buildPaperFunnelPreview({ ...cohorts, averageOrderCents: Number.MAX_SAFE_INTEGER })).toThrow("INVALID_PAPER_COHORT");
    expect(buildPaperFunnelPreview({ impressions: 0, clicks: 0, leads: 0, purchases: 0, averageOrderCents: 0 }).rates).toEqual({
      ctaPct: null, leadPct: null, purchasePct: null,
    });
  });
});
