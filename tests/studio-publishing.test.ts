import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  isStudioPublishingJob, parseStudioPublishKey, studioPublicationEnabled, studioPublishingAsset,
  studioPublishingPlan, studioPublishKey, studioScheduleInput, verifyStudioPublishingAsset,
} from "../server/studio-publishing";

const origin = "https://studio.cybersarah-ki.com";
const photo = { persona: "mira", kind: "photo" } as const;
const clip = { ...photo, kind: "clip" } as const;

describe("Studio publishing approvals and evidence", () => {
  it("defaults off and lists only supported formats and configured channels", () => {
    expect(studioPublicationEnabled({})).toBe(false);
    expect(studioPublicationEnabled({ STUDIO_PUBLISHING_ENABLED: "1", PUBLISHING_AUTOPILOT: "off" })).toBe(false);
    const credentials = { tiktok: { token: "fixture" }, instagram: { token: "fixture", endpointUserId: "fixture" } };
    expect(studioPublishingPlan(photo, credentials, origin, false).every(item => !item.ready)).toBe(true);
    expect(studioPublishingPlan(photo, credentials, origin, true).filter(item => item.ready).map(item => item.platform)).toEqual(["instagram"]);
    expect(studioPublishingPlan(clip, credentials, origin, true).filter(item => item.ready).map(item => item.platform)).toEqual(["instagram", "tiktok"]);
    expect(studioPublishingPlan(clip, { linkedin: { token: "fixture", endpointUserId: "fixture" } }, null, true)
      .find(item => item.platform === "linkedin")).toMatchObject({ format: "text", ready: true });
    for (const base of ["http://studio.cybersarah-ki.com", "https://localhost", "https://studio.cybersarah-ki.com/redirect", "https://user@studio.cybersarah-ki.com"]) {
      expect(studioPublishingAsset(base, clip)).toBeNull();
    }
  });

  it("requires explicit approval and a unique selection with idempotent slot keys", () => {
    const scheduledAt = "2026-12-09T12:15:00.000Z";
    const request = { ...clip, scheduledAt, channels: ["instagram"] };
    expect(studioScheduleInput.safeParse(request).success).toBe(false);
    expect(studioScheduleInput.safeParse({ ...request, approval: "STUDIO_PUBLISH_APPROVED" }).success).toBe(true);
    expect(studioScheduleInput.safeParse({ ...request, channels: ["instagram", "instagram"], approval: "STUDIO_PUBLISH_APPROVED" }).success).toBe(false);
    const key = `${studioPublishKey(clip, new Date(scheduledAt))}|instagram`;
    expect(isStudioPublishingJob(key)).toBe(true);
    expect(parseStudioPublishKey(key)).toEqual(clip);
    expect(parseStudioPublishKey(key.replace("mira", "foreign"))).toBeNull();
  });

  it("compares actual media bytes and rejects mismatched or oversized content", async () => {
    const bytes = readFileSync(new URL("../assets/persona-media/mira.mp4", import.meta.url));
    const url = studioPublishingAsset(origin, clip)!;
    const asset = () => new Response(new Uint8Array(bytes), { headers: { "content-type": "video/mp4" } });
    const good = vi.fn<typeof fetch>(async () => asset());
    await expect(verifyStudioPublishingAsset(clip, url, good)).resolves.toBe(true);
    expect(good).toHaveBeenCalledWith(url, expect.objectContaining({ redirect: "error", cache: "no-store" }));
    const wrong = Buffer.from(bytes);
    wrong[wrong.length - 1] ^= 1;
    await expect(verifyStudioPublishingAsset(clip, url, async () => new Response(new Uint8Array(wrong), { headers: { "content-type": "video/mp4" } }))).resolves.toBe(false);
    await expect(verifyStudioPublishingAsset(clip, url, async () => new Response(new Uint8Array(bytes.length + 1), { headers: { "content-type": "video/mp4" } }))).resolves.toBe(false);
    await expect(verifyStudioPublishingAsset(clip, url, async () => new Response("<html>", { headers: { "content-type": "text/html" } }))).resolves.toBe(false);
  });
});
