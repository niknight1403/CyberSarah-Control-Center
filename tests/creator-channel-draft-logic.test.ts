import { describe, expect, it } from "vitest";
import { DEFAULT_CREATOR_CAPABILITY_MANIFEST } from "../server/creator-capability-registry";
import { buildCreatorChannelDrafts } from "../server/creator-channel-draft-logic";
const offer = { offerId: 7, title: "Produktdemo", personaId: "jules" as const };
describe("Creator-Kanalentwürfe", () => {
  it("uses the built-in generator with disclosure and three distinct platforms, always draft-only", async () => {
    const draft = await buildCreatorChannelDrafts(DEFAULT_CREATOR_CAPABILITY_MANIFEST,offer);
    expect(draft).toMatchObject({ offerId:7,status:"DRAFT",publishable:false });
    expect(new Set(draft?.assets.map(item=>item.platform))).toEqual(new Set(["instagram","tiktok","linkedin"]));
    expect(draft?.assets).toHaveLength(6);
    expect(draft?.disclosure).toMatch(/KI/i);
  });
  it("blocks generation when disclosure is disabled or the pack is off", async () => {
    const manifest=structuredClone(DEFAULT_CREATOR_CAPABILITY_MANIFEST);
    manifest.plugins.find(x=>x.id==="synthetic-disclosure")!.enabled=false;
    await expect(buildCreatorChannelDrafts(manifest,offer)).resolves.toBeNull();
    manifest.packs.find(x=>x.id==="ai-influencer-launch")!.enabled=false;
    await expect(buildCreatorChannelDrafts(manifest,offer)).resolves.toBeNull();
  });
});
