import { afterEach, describe, expect, it, vi } from "vitest";

import {
  FACTORY_INFLUENCER_KEYS,
  FACTORY_INFLUENCERS,
  PUBLISHING_CHANNEL_KEYS,
  PUBLISHING_CHANNELS,
  buildFactoryHealth,
  buildPublishingRequest,
  isPublishingAllowedWithoutApproval,
  publishingRoute,
} from "../lib/influencer-factory-logic";
import { influencerFactoryRouter } from "../server/influencer-factory-router";
import { listFactory, listPublishingRequests, requestPublishing } from "../server/influencer-factory-service";
import type { TrpcContext } from "../server/_core/context";

const ctx = (role: "admin" | "user" | null): TrpcContext =>
  ({
    user: role ? { role, openId: "test-open-id" } as NonNullable<TrpcContext["user"]> : null,
    req: { headers: {} } as TrpcContext["req"],
    res: { locals: {} } as TrpcContext["res"],
  }) as TrpcContext;

describe("Influencer-Factory: 3 Influencer + 3 Channels", () => {
  it("definiert CyberSarah, TechLuna, FutureMax mit Nische/Tonalitaet/Plattformen/Pillars/Disclosure", () => {
    expect(FACTORY_INFLUENCER_KEYS).toEqual(["cybersarah", "techluna", "futuremax"]);
    expect(FACTORY_INFLUENCERS.map((i) => i.name)).toEqual(["CyberSarah", "TechLuna", "FutureMax"]);
    for (const inf of FACTORY_INFLUENCERS) {
      expect(inf.niche.length).toBeGreaterThan(0);
      expect(inf.tonality.length).toBeGreaterThan(0);
      expect(inf.platforms.length).toBeGreaterThan(0);
      expect(inf.contentPillars.length).toBeGreaterThan(0);
      expect(inf.disclosure.length).toBeGreaterThan(0);
    }
  });

  it("definiert Video, SEO Blog, Social Poster — alle requiresApproval", () => {
    expect(PUBLISHING_CHANNEL_KEYS).toEqual(["video", "seoBlog", "socialPoster"]);
    expect(PUBLISHING_CHANNELS.map((c) => c.label)).toEqual(["Video", "SEO Blog", "Social Poster"]);
    for (const channel of PUBLISHING_CHANNELS) {
      expect(channel.requiresApproval).toBe(true);
      expect(channel.description.length).toBeGreaterThan(0);
    }
  });
});

describe("buildFactoryHealth", () => {
  it("healthy bei active ohne Backlog", () => {
    expect(buildFactoryHealth({ influencerStatus: "active", pendingApprovals: 0, pendingDrafts: 0, failedJobs: 0 })).toEqual({ health: "healthy", reasons: [] });
  });
  it("degraded bei Fehlern/Backlog", () => {
    const result = buildFactoryHealth({ influencerStatus: "active", pendingApprovals: 7, pendingDrafts: 12, failedJobs: 1 });
    expect(result.health).toBe("degraded");
    expect(result.reasons.length).toBeGreaterThan(0);
  });
  it("blocked bei inaktivem Influencer oder >=3 Fehlern", () => {
    expect(buildFactoryHealth({ influencerStatus: "draft", pendingApprovals: 0, pendingDrafts: 0, failedJobs: 0 }).health).toBe("blocked");
    expect(buildFactoryHealth({ influencerStatus: "active", pendingApprovals: 0, pendingDrafts: 0, failedJobs: 3 }).health).toBe("blocked");
  });
});

describe("Publishing-Validierung + Route (Human Approval)", () => {
  it("akzeptiert gueltige Requests (Topic 3..500)", () => {
    const result = buildPublishingRequest({ influencerKey: "cybersarah", channel: "video", topic: "KI im Alltag", platform: "tiktok" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.request.topic).toBe("KI im Alltag");
    expect(result.request.platform).toBe("tiktok");
    expect(result.request.scheduledFor).toBeNull();
  });

  it("lehnt zu kurze/lang und leere Topics ab", () => {
    expect(buildPublishingRequest({ influencerKey: "techluna", channel: "seoBlog", topic: "ab" }).ok).toBe(false);
    expect(buildPublishingRequest({ influencerKey: "techluna", channel: "seoBlog", topic: "x".repeat(501) }).ok).toBe(false);
    expect(buildPublishingRequest({ influencerKey: "techluna", channel: "seoBlog", topic: "   " }).ok).toBe(false);
  });

  it("lehnt unbekannte Influencer/Channels ab (Fail-Closed)", () => {
    expect(buildPublishingRequest({ influencerKey: "nova", channel: "video", topic: "Gutes Thema" }).ok).toBe(false);
    expect(buildPublishingRequest({ influencerKey: "futuremax", channel: "radio", topic: "Gutes Thema" }).ok).toBe(false);
  });

  it("Route verlangt immer Human Approval", () => {
    const built = buildPublishingRequest({ influencerKey: "futuremax", channel: "socialPoster", topic: "Growth-Test" });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(publishingRoute(built.request)).toEqual({ approvalKind: "publishing", draftKind: "content", requiresHumanApproval: true, nextStep: "human_approval" });
  });

  it("Publishing ohne Freigabe ist niemals erlaubt", () => {
    expect(isPublishingAllowedWithoutApproval()).toBe(false);
  });
});

describe("Influencer-Factory-Router + Service (Fail-Closed ohne DB)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("registriert factory/influencers/requestPublishing/publishingQueue", () => {
    const caller = influencerFactoryRouter.createCaller(ctx("admin"));
    expect(caller.factory).toBeTypeOf("function");
    expect(caller.influencers).toBeTypeOf("function");
    expect(caller.requestPublishing).toBeTypeOf("function");
    expect(caller.publishingQueue).toBeTypeOf("function");
  });

  it("verwehrt anonymen und nicht-admin-Zugriff", async () => {
    await expect(influencerFactoryRouter.createCaller(ctx(null)).factory()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(influencerFactoryRouter.createCaller(ctx("user")).factory()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      influencerFactoryRouter.createCaller(ctx("user")).requestPublishing({ influencerKey: "cybersarah", channel: "video", topic: "Gutes Thema" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(influencerFactoryRouter.createCaller(ctx(null)).publishingQueue({ limit: 10 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("ohne DATABASE_URL -> PRECONDITION_FAILED (Router + Service)", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const caller = influencerFactoryRouter.createCaller(ctx("admin"));
    await expect(caller.factory()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(caller.influencers()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(caller.publishingQueue({ limit: 5 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(caller.requestPublishing({ influencerKey: "techluna", channel: "seoBlog", topic: "Gutes Thema" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(listFactory()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(requestPublishing({ influencerKey: "cybersarah", channel: "video", topic: "Gutes Thema" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(listPublishingRequests(10)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  it("requestPublishing validiert vor DB-Zugriff (BAD_REQUEST bei schlechtem Topic)", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const caller = influencerFactoryRouter.createCaller(ctx("admin"));
    await expect(caller.requestPublishing({ influencerKey: "cybersarah", channel: "video", topic: "ab" })).rejects.toThrow();
  });
});
