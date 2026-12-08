import { describe, expect, it } from "vitest";
import { buildStudioPost, STUDIO_POST_CHANNELS, studioPostCanExport } from "../lib/studio-post-pack";
import { DEFAULT_CREATOR_CAPABILITY_MANIFEST } from "../server/creator-capability-registry";

describe("Creator Posting-Pack", () => {
  it.each(STUDIO_POST_CHANNELS)("prepares copy and distinct file formats for %s", channel => {
    for (const id of ["mira", "jules", "nika"] as const) {
      const photo = buildStudioPost(id, "photo", channel);
      const clip = buildStudioPost(id, "clip", channel);
      expect(photo).toMatchObject({ filename: `cybersarah-${id}.jpg`, mimeType: "image/jpeg" });
      expect(clip).toMatchObject({ filename: `cybersarah-${id}.mp4`, mimeType: "video/mp4" });
      expect(photo.caption).not.toBe(clip.caption);
      for (const post of [photo, clip]) expect(post.caption).toContain("KI-generiertes Porträt");
    }
  });

  it("only allows exporting after both review checks and when not busy", () => {
    expect(studioPostCanExport([], false)).toBe(false);
    expect(studioPostCanExport([true, false], false)).toBe(false);
    expect(studioPostCanExport([true, true], true)).toBe(false);
    expect(studioPostCanExport([true, true], false)).toBe(true);
    expect(studioPostCanExport([true, true, true], false)).toBe(false);
  });

  it("registers the posting catalog, draft tools and disclosure hooks", () => {
    const pack = DEFAULT_CREATOR_CAPABILITY_MANIFEST.packs.find(item => item.id === "creator-posting");
    expect(pack).toMatchObject({ enabled: true, catalogIds: ["studio-posting"],
      toolIds: ["asset-builder", "attribution-link"], pluginIds: ["brief-safety", "synthetic-disclosure"] });
    expect(DEFAULT_CREATOR_CAPABILITY_MANIFEST.catalogs.find(item => item.id === "studio-posting")?.entries).toHaveLength(2);
  });
});
